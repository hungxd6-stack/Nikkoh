import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  Receipt,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  Project,
  SiteAdvanceAttachment,
  SiteAdvanceExpenseLineItem,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import { extractReceiptWithAi } from '../services/contractAiService';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  canApproveSiteAdvance,
  canCreateFieldPoProposal,
  canCreateSiteAdvanceRequest,
  canDisburseOrReconcileSiteAdvance,
  isRestrictedExpensesTabViewer,
} from '../utils/permissions';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  computeAdvanceReconciliation,
  type CreateFieldPoProposalPayload,
  type CreateSiteAdvancePayload,
  type DisburseSiteAdvancePayload,
  isFieldProposalPaidFromSiteAdvance,
  resolveTargetAdvanceIdForUnlinkedItem,
  type SubmitSiteAdvanceSettlementPayload,
  syncConstructionAdvancesToSiteAdvances,
} from '../utils/siteSupervisorWorkflow';
import { CurrencyInput } from './CurrencyInput';
import { FieldPoProposalModal } from './FieldPoProposalModal';

interface SiteAdvanceSettlementPanelProps {
  project: Project;
  currentUser: UserAccount;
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
  onSaveSiteAdvanceDraft?: (
    projectId: string,
    advanceId: string,
    payload: SubmitSiteAdvanceSettlementPayload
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
  onJumpToPurchaseOrdersTab?: (poId?: string) => void;
  onCreateAdHocPaymentRequest?: (
    projectId: string,
    poId: string,
    payload: {
      label: string;
      amount: number;
      expectedDate?: string;
      reason?: string;
    }
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: { id: string } }>
    | { ok: boolean; error?: string; paymentRequest?: { id: string } };
  onCreateFieldPoProposal?: (
    projectId: string,
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onReviewFieldPoProposalAdvance?: (
    projectId: string,
    proposalId: string,
    decision: 'APPROVE_ADVANCE' | 'REDIRECT_TO_NEW_FUND',
    note?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  actionReasonByAdvanceId?: Record<string, string>;
  onlyShowActionable?: boolean;
  onToggleOnlyShowActionable?: () => void;
  actionableCount?: number;
}

export const SiteAdvanceSettlementPanel: React.FC<
  SiteAdvanceSettlementPanelProps
> = ({
  project,
  currentUser,
  onCreateSiteAdvance,
  onReviewSiteAdvance,
  onDisburseSiteAdvance,
  onSaveSiteAdvanceDraft,
  onSubmitSiteAdvanceSettlement,
  onReconcileSiteAdvance,
  onJumpToPurchaseOrdersTab,
  onCreateAdHocPaymentRequest,
  onCreateFieldPoProposal,
  onReviewFieldPoProposalAdvance,
  actionReasonByAdvanceId,
  onlyShowActionable = false,
  onToggleOnlyShowActionable,
  actionableCount = 0,
}) => {
  const isGroup3PersonalView = isRestrictedExpensesTabViewer(currentUser, project);
  const canCreateRequest = canCreateSiteAdvanceRequest(currentUser, project);
  const canProposeFieldPo = canCreateFieldPoProposal(currentUser, project);
  const canApprove = canApproveSiteAdvance(currentUser, project);
  const canDisburseOrReconcile = canDisburseOrReconcileSiteAdvance(
    currentUser,
    project
  );

  const allAdvances = useMemo(
    () => syncConstructionAdvancesToSiteAdvances(project),
    [project]
  );

  const visibleAdvances = useMemo(() => {
    const all = allAdvances;
    if (isGroup3PersonalView) {
      if (currentUser.role === 'SITE_SUPERVISOR') {
        // Giám sát thấy các khoản tạm ứng của mình và các khoản tạm ứng thi công đang mở của dự án
        return all.filter(
          (a) =>
            a.createdById === currentUser.id ||
            a.holderName === currentUser.name ||
            a.status === 'DISBURSED_OPEN' ||
            a.status === 'SETTLEMENT_SUBMITTED'
        );
      }
      return all.filter((a) => a.createdById === currentUser.id);
    }
    return all;
  }, [allAdvances, isGroup3PersonalView, currentUser.id, currentUser.name, currentUser.role]);

  const displayedAdvances = useMemo(() => {
    if (!onlyShowActionable || !actionReasonByAdvanceId) return visibleAdvances;
    return visibleAdvances.filter((a) => Boolean(actionReasonByAdvanceId[a.id]));
  }, [visibleAdvances, onlyShowActionable, actionReasonByAdvanceId]);

  // Create Advance Modal & Field PO Proposal Modal state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showFieldProposalModal, setShowFieldProposalModal] = useState(false);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [requestedAmount, setRequestedAmount] = useState<number>(0);
  const [neededDate, setNeededDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [requestNote, setRequestNote] = useState('');
  const [requestAttachments, setRequestAttachments] = useState<
    SiteAdvanceAttachment[]
  >([]);
  const [uploadingReqFile, setUploadingReqFile] = useState(false);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const settlingAdvanceRef = useRef(false);

  // Reject reason per advance
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>(
    {}
  );

  // Accountant disbursement drafts per advance
  const [disburseDraftMap, setDisburseDraftMap] = useState<
    Record<
      string,
      {
        disbursedAmount: number;
        disbursedDate: string;
        voucherNumber: string;
        voucherUrl?: string;
        voucherName?: string;
      }
    >
  >({});
  const [uploadingUncId, setUploadingUncId] = useState<string | null>(null);

  // Supervisor settlement drafts per advance
  type SettlementDraftState = {
    manualSpentAmount: number;
    expenseItems: SiteAdvanceExpenseLineItem[];
    note: string;
    attachments: SiteAdvanceAttachment[];
  };
  const [settlementDraftMap, setSettlementDraftMap] = useState<
    Record<string, SettlementDraftState>
  >({});
  const latestDraftRef = useRef<Record<string, SettlementDraftState>>({});
  const autoSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [draftSaveStatusMap, setDraftSaveStatusMap] = useState<
    Record<string, 'saving' | 'saved' | 'error'>
  >({});
  const [uploadingReceiptId, setUploadingReceiptId] = useState<string | null>(
    null
  );
  const [scanningRowKey, setScanningRowKey] = useState<string | null>(null);
  const [receiptProgressText, setReceiptProgressText] = useState('');
  const [busyAdvanceId, setBusyAdvanceId] = useState<string | null>(null);
  const [finalActualSpentMap, setFinalActualSpentMap] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      Object.values(autoSaveTimersRef.current).forEach((t) => clearTimeout(t));
      autoSaveTimersRef.current = {};
    };
  }, []);

  const getDisburseDraft = (adv: SiteAdvanceRequest) =>
    disburseDraftMap[adv.id] ?? {
      disbursedAmount: adv.requestedAmount,
      disbursedDate: new Date().toISOString().slice(0, 10),
      voucherNumber: '',
    };

  const buildBaseSettlementDraft = (adv: SiteAdvanceRequest): SettlementDraftState => {
    const items = Array.isArray(adv.expenseItems) ? adv.expenseItems : [];
    const sum = items.reduce(
      (acc, item) => acc + Math.max(0, Math.round(Number(item.amount) || 0)),
      0
    );
    return {
      manualSpentAmount: sum,
      expenseItems: items,
      note: adv.settlementNote ?? '',
      attachments: adv.settlementAttachments ?? [],
    };
  };

  const getSettlementDraft = (adv: SiteAdvanceRequest): SettlementDraftState =>
    settlementDraftMap[adv.id] ?? buildBaseSettlementDraft(adv);

  const persistSettlementDraft = async (
    adv: SiteAdvanceRequest,
    explicitDraft?: SettlementDraftState,
    showSuccessToast = false
  ) => {
    if (!onSaveSiteAdvanceDraft) return;
    if (autoSaveTimersRef.current[adv.id]) {
      clearTimeout(autoSaveTimersRef.current[adv.id]);
      delete autoSaveTimersRef.current[adv.id];
    }
    const targetDraft =
      explicitDraft ?? latestDraftRef.current[adv.id] ?? getSettlementDraft(adv);
    const exactSum = targetDraft.expenseItems.reduce(
      (sum, item) => sum + Math.max(0, Math.round(Number(item.amount) || 0)),
      0
    );
    setDraftSaveStatusMap((prev) => ({ ...prev, [adv.id]: 'saving' }));
    try {
      const res = await onSaveSiteAdvanceDraft(project.id, adv.id, {
        manualSpentAmount: exactSum,
        expenseItems: targetDraft.expenseItems,
        attachments: targetDraft.attachments,
        note: targetDraft.note,
      });
      if (!res.ok) {
        setDraftSaveStatusMap((prev) => ({ ...prev, [adv.id]: 'error' }));
        if (showSuccessToast) {
          setFeedback({
            type: 'err',
            text: res.error || 'Không thể lưu bảng kê chi lẻ vào hệ thống.',
          });
        }
      } else {
        setDraftSaveStatusMap((prev) => ({ ...prev, [adv.id]: 'saved' }));
        if (showSuccessToast) {
          setFeedback({
            type: 'ok',
            text: `Đã lưu bảng kê chi lẻ (${targetDraft.expenseItems.length} dòng · ${formatVND(exactSum)}) vào hệ thống Supabase.`,
          });
        }
      }
    } catch {
      setDraftSaveStatusMap((prev) => ({ ...prev, [adv.id]: 'error' }));
    }
  };

  const scheduleAutoSaveDraft = (adv: SiteAdvanceRequest, draft: SettlementDraftState) => {
    if (!onSaveSiteAdvanceDraft) return;
    if (autoSaveTimersRef.current[adv.id]) {
      clearTimeout(autoSaveTimersRef.current[adv.id]);
    }
    autoSaveTimersRef.current[adv.id] = setTimeout(() => {
      delete autoSaveTimersRef.current[adv.id];
      void persistSettlementDraft(adv, latestDraftRef.current[adv.id] ?? draft, false);
    }, 600);
  };

  const updateSettlementExpenseItems = (
    adv: SiteAdvanceRequest,
    updater: (items: SiteAdvanceExpenseLineItem[]) => SiteAdvanceExpenseLineItem[],
    saveMode: 'debounced' | 'immediate' = 'debounced'
  ) => {
    let computedNextDraft: SettlementDraftState | null = null;
    setSettlementDraftMap((prev) => {
      const cur = prev[adv.id] ?? buildBaseSettlementDraft(adv);
      const nextItems = updater(cur.expenseItems);
      const nextSum = nextItems.reduce(
        (sum, item) => sum + Math.max(0, Math.round(Number(item.amount) || 0)),
        0
      );
      const nextDraft: SettlementDraftState = {
        ...cur,
        expenseItems: nextItems,
        manualSpentAmount: nextSum,
      };
      latestDraftRef.current[adv.id] = nextDraft;
      computedNextDraft = nextDraft;
      return {
        ...prev,
        [adv.id]: nextDraft,
      };
    });

    if (computedNextDraft) {
      if (saveMode === 'immediate') {
        void persistSettlementDraft(adv, computedNextDraft, false);
      } else {
        scheduleAutoSaveDraft(adv, computedNextDraft);
      }
    }
  };

  const handleUploadExpenseRowReceipt = async (
    adv: SiteAdvanceRequest,
    rowId: string,
    file?: File | null
  ) => {
    if (!file) return;
    const key = `${adv.id}:${rowId}`;
    setScanningRowKey(key);
    try {
      const uploadRes = await uploadFileToNikkohStorage(
        file,
        'site-advances',
        project.id
      );
      if (!uploadRes.ok || !uploadRes.publicUrl) {
        setFeedback({
          type: 'err',
          text: uploadRes.error || 'Không thể tải ảnh hóa đơn chi lẻ.',
        });
        return;
      }

      // Gắn file hóa đơn ngay lập tức và lưu vào hệ thống
      updateSettlementExpenseItems(
        adv,
        (items) =>
          items.map((it) =>
            it.id === rowId
              ? {
                  ...it,
                  receiptUrl: uploadRes.publicUrl!,
                  receiptName: uploadRes.fileName || file.name,
                }
              : it
          ),
        'immediate'
      );

      // AI đọc nhanh Ngày / Nội dung / Số tiền từ ảnh/PDF hóa đơn
      setReceiptProgressText('Đang đọc hóa đơn...');
      const aiRes = await extractReceiptWithAi(file, (p) =>
        setReceiptProgressText(p.message)
      );
      if (aiRes.ok && aiRes.data) {
        const extracted = aiRes.data;
        updateSettlementExpenseItems(
          adv,
          (items) =>
            items.map((it) =>
              it.id === rowId
                ? {
                    ...it,
                    date: extracted.date || it.date || new Date().toISOString().slice(0, 10),
                    description:
                      it.description && it.description.trim()
                        ? it.description
                        : extracted.description || it.description,
                    amount:
                      it.amount > 0
                        ? it.amount
                        : extracted.amount > 0
                        ? extracted.amount
                        : it.amount,
                    aiExtracted: true,
                  }
                : it
            ),
          'immediate'
        );
        setFeedback({
          type: 'ok',
          text: `Đã tải hóa đơn "${file.name}", AI tự động điền và lưu vào hệ thống.`,
        });
      }
    } finally {
      setScanningRowKey(null);
      setReceiptProgressText('');
    }
  };

  const handleUploadRequestAttachment = async (file?: File | null) => {
    if (!file) return;
    setUploadingReqFile(true);
    const res = await uploadFileToNikkohStorage(
      file,
      'site-advances',
      project.id
    );
    setUploadingReqFile(false);
    if (!res.ok || !res.publicUrl) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể tải lên tệp đính kèm đề xuất tạm ứng.',
      });
      return;
    }
    setRequestAttachments((prev) => [
      ...prev,
      {
        id: `adv-req-att-${Date.now()}`,
        name: res.fileName || file.name,
        url: res.publicUrl!,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.name,
      },
    ]);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateSiteAdvance || creating || creatingRef.current) return;
    creatingRef.current = true;
    setFeedback(null);
    setCreating(true);
    try {
      const res = await onCreateSiteAdvance(project.id, {
        description: description.trim(),
        requestedAmount: Math.round(requestedAmount),
        neededDate,
        note: requestNote.trim(),
        requestAttachments,
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể gửi đề xuất tạm ứng.',
        });
        return;
      }
      setDescription('');
      setRequestedAmount(0);
      setRequestNote('');
      setRequestAttachments([]);
      setShowCreateForm(false);
      setFeedback({
        type: 'ok',
        text: 'Đã gửi đề xuất Tạm ứng / Chi phí công trường tới PM phụ trách duyệt.',
      });
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleUploadDisburseUnc = async (
    adv: SiteAdvanceRequest,
    file?: File | null
  ) => {
    if (!file) return;
    setUploadingUncId(adv.id);
    const res = await uploadFileToNikkohStorage(
      file,
      'site-advances',
      project.id
    );
    setUploadingUncId(null);
    if (!res.ok || !res.publicUrl) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể tải UNC / phiếu chi.',
      });
      return;
    }
    const prev = getDisburseDraft(adv);
    setDisburseDraftMap((m) => ({
      ...m,
      [adv.id]: {
        ...prev,
        voucherUrl: res.publicUrl,
        voucherName: res.fileName || file.name,
      },
    }));
  };

  const handleUploadSettlementReceipt = async (
    adv: SiteAdvanceRequest,
    file?: File | null
  ) => {
    if (!file) return;
    setUploadingReceiptId(adv.id);
    const res = await uploadFileToNikkohStorage(
      file,
      'site-advances',
      project.id
    );
    setUploadingReceiptId(null);
    if (!res.ok || !res.publicUrl) {
      setFeedback({
        type: 'err',
        text: res.error || 'Không thể tải hóa đơn hoàn ứng.',
      });
      return;
    }
    const prev = getSettlementDraft(adv);
    const nextDraft: SettlementDraftState = {
      ...prev,
      attachments: [
        ...prev.attachments,
        {
          id: `adv-settle-att-${Date.now()}`,
          name: res.fileName || file.name,
          url: res.publicUrl!,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
        },
      ],
    };
    latestDraftRef.current[adv.id] = nextDraft;
    setSettlementDraftMap((m) => ({
      ...m,
      [adv.id]: nextDraft,
    }));
    void persistSettlementDraft(adv, nextDraft, false);
  };

  const renderStatusBadge = (status: SiteAdvanceRequest['status']) => {
    switch (status) {
      case 'PENDING_PM_APPROVAL':
        return (
          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
            Chờ PM duyệt
          </span>
        );
      case 'APPROVED_WAITING_ACCOUNTANT':
        return (
          <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 text-[11px] font-semibold">
            PM đã duyệt — Chờ Kế toán tạm ứng
          </span>
        );
      case 'REJECTED_BY_PM':
        return (
          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[11px] font-semibold">
            PM từ chối
          </span>
        );
      case 'DISBURSED_OPEN':
        return (
          <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 text-[11px] font-semibold">
            Đã tạm ứng — Chờ hoàn ứng
          </span>
        );
      case 'SETTLEMENT_SUBMITTED':
        return (
          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
            Chờ Kế toán kiểm tra hoàn ứng
          </span>
        );
      case 'SETTLED':
        return (
          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
            Đã hoàn ứng tất toán
          </span>
        );
    }
  };

  const totals = useMemo(() => {
    let totalDisbursed = 0;
    let totalActualSpent = 0;
    let totalSurplus = 0;
    let totalOverage = 0;
    let openCount = 0;
    for (const adv of visibleAdvances) {
      if (
        adv.status === 'DISBURSED_OPEN' ||
        adv.status === 'SETTLEMENT_SUBMITTED' ||
        adv.status === 'SETTLED'
      ) {
        const s = computeAdvanceReconciliation(adv, project);
        totalDisbursed += s.disbursedAmount;
        totalActualSpent += s.totalActualSpent;
        if (adv.status !== 'SETTLED') {
          totalSurplus += s.surplusAmount;
          totalOverage += s.overageAmount;
        }
      }
      if (adv.status !== 'SETTLED' && adv.status !== 'REJECTED_BY_PM') {
        openCount += 1;
      }
    }
    return { totalDisbursed, totalActualSpent, totalSurplus, totalOverage, openCount };
  }, [visibleAdvances, project]);

  return (
    <div
      id="site-advance-settlement-section"
      data-testid="site-advance-settlement-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Wallet className="w-4 h-4 text-slate-900" />
          <h3 className="text-sm font-bold text-slate-900">
            {isGroup3PersonalView
              ? `Bảng Theo dõi Tạm ứng & Hoàn ứng Công trường của tôi (${visibleAdvances.length})`
              : `Theo dõi Tạm ứng & Hoàn ứng Công trường (${visibleAdvances.length})`}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onToggleOnlyShowActionable && actionableCount > 0 && (
            <button
              type="button"
              data-testid="site-advance-filter-my-actions"
              onClick={onToggleOnlyShowActionable}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                onlyShowActionable
                  ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-current" />
              <span>Cần xử lý ({actionableCount})</span>
            </button>
          )}
          {canProposeFieldPo && onCreateFieldPoProposal && (
            <button
              type="button"
              data-testid="open-field-po-from-advance-btn"
              onClick={() => setShowFieldProposalModal(true)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Đề xuất Tổ thợ / Vật tư ngoài</span>
            </button>
          )}
          {canCreateRequest && (
            <button
              type="button"
              data-testid="open-create-site-advance-btn"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {showCreateForm ? 'Đóng biểu mẫu' : 'Đề xuất Tạm ứng Công trường'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* 4-Card Reconciliation Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50">
          <span className="text-slate-500 block">Đã nhận tạm ứng</span>
          <span className="font-mono-tabular font-bold text-sm text-slate-900 mt-1 block">
            {formatVND(totals.totalDisbursed)}
          </span>
          <span className="text-[11px] text-slate-500">{totals.openCount} hồ sơ đang mở</span>
        </div>
        <div className="p-3 rounded-lg border border-slate-200 bg-slate-50">
          <span className="text-slate-500 block">Đã chi thực tế</span>
          <span className="font-mono-tabular font-bold text-sm text-emerald-700 mt-1 block">
            {formatVND(totals.totalActualSpent)}
          </span>
          <span className="text-[11px] text-slate-500">PO tạm ứng + Hóa đơn trực tiếp</span>
        </div>
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/50">
          <span className="text-amber-900 block">Dư phải hoàn trả</span>
          <span className="font-mono-tabular font-bold text-sm text-amber-800 mt-1 block">
            {formatVND(totals.totalSurplus)}
          </span>
          <span className="text-[11px] text-amber-700">Chưa tất toán hoàn trả công ty</span>
        </div>
        <div className="p-3 rounded-lg border border-rose-200 bg-rose-50/50">
          <span className="text-rose-900 block">Chi vượt cần thanh toán bổ sung</span>
          <span className="font-mono-tabular font-bold text-sm text-rose-700 mt-1 block">
            {formatVND(totals.totalOverage)}
          </span>
          <span className="text-[11px] text-rose-700">Chờ PM duyệt &amp; Kế toán chi thêm</span>
        </div>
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

      {/* Create Site Advance Request Form */}
      {showCreateForm && canCreateRequest && (
        <form
          onSubmit={handleCreateSubmit}
          data-testid="create-site-advance-form"
          className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900">
              Đề xuất Tạm ứng / Chi phí hiện trường (Gửi PM phụ trách duyệt)
            </h4>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Nội dung đề xuất tạm ứng *
              </label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="VD: Tạm ứng chi phí vật tư phụ, bốc xếp và nhân công lẻ tuần 2"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Số tiền đề xuất (VNĐ) *
              </label>
              <CurrencyInput
                required
                value={requestedAmount}
                onChangeValue={setRequestedAmount}
                placeholder="VD: 15.000.000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Ngày cần chi *
              </label>
              <input
                type="date"
                required
                value={neededDate}
                onChange={(e) => setNeededDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Ghi chú dự trù (tùy chọn)
            </label>
            <input
              type="text"
              value={requestNote}
              onChange={(e) => setRequestNote(e.target.value)}
              placeholder="Ghi chú chi tiết các đầu mục dự kiến chi..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingReqFile
                    ? 'Đang tải tệp...'
                    : 'Đính kèm dự trù / bảng kê'}
                </span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) =>
                    void handleUploadRequestAttachment(e.target.files?.[0])
                  }
                  className="hidden"
                />
              </label>
              {requestAttachments.map((att) => (
                <a
                  key={att.id}
                  href={att.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 text-blue-700 hover:underline font-semibold"
                >
                  <ExternalLink className="w-3 h-3" />
                  {att.name}
                </a>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creating || uploadingReqFile}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {creating ? 'Đang gửi...' : 'Gửi PM duyệt tạm ứng'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Advances List */}
      {displayedAdvances.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          {onlyShowActionable
            ? 'Không có khoản tạm ứng công trường nào cần bạn xử lý.'
            : 'Chưa có khoản tạm ứng công trường nào được tạo trong dự án này.'}
        </div>
      ) : (
        <div className="space-y-4">
          {displayedAdvances.map((adv) => {
            const disburseDraft = getDisburseDraft(adv);
            const settleDraft = getSettlementDraft(adv);
            const isDisbursedOrBeyond =
              adv.status === 'DISBURSED_OPEN' ||
              adv.status === 'SETTLEMENT_SUBMITTED' ||
              adv.status === 'SETTLED';
            const isOwnerOrMgr =
              adv.createdById === currentUser.id ||
              currentUser.role === 'SUPER_ADMIN' ||
              currentUser.role === 'ACCOUNTANT' ||
              currentUser.role === 'PROJECT_DIRECTOR' ||
              (currentUser.role === 'PM' && project.leadPmId === currentUser.id);
            const canEditSettlement =
              (adv.status === 'DISBURSED_OPEN' ||
                adv.status === 'SETTLEMENT_SUBMITTED') &&
              isOwnerOrMgr;

            const draftItemsSum = settleDraft.expenseItems.reduce(
              (sum, it) => sum + Math.max(0, Math.round(Number(it.amount) || 0)),
              0
            );
            const effectiveCandidate: SiteAdvanceRequest = canEditSettlement
              ? {
                  ...adv,
                  expenseItems: settleDraft.expenseItems,
                  manualSpentAmount: draftItemsSum,
                  settlementAttachments: settleDraft.attachments,
                  settlementNote: settleDraft.note,
                }
              : adv;
            const summary = computeAdvanceReconciliation(
              effectiveCandidate,
              project
            );
            const isBusy = busyAdvanceId === adv.id;
            const myActionReason = actionReasonByAdvanceId?.[adv.id];

            return (
              <div
                key={adv.id}
                id={`alert-target-site-advance-${adv.id}`}
                data-testid={`site-advance-card-${adv.id}`}
                className={`rounded-xl border p-4 space-y-3 text-xs ${
                  myActionReason
                    ? 'border-rose-200 bg-rose-50/40'
                    : 'border-slate-200/80 bg-white shadow-sm'
                }`}
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">
                        {adv.description}
                      </span>
                      {myActionReason && (
                        <span
                          data-testid={`site-advance-my-action-badge-${adv.id}`}
                          className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-900"
                        >
                          🔴 Việc của bạn: {myActionReason}
                        </span>
                      )}
                      {renderStatusBadge(adv.status)}
                      {adv.isAutoSyncedFromExpense && (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-semibold">
                          Đồng bộ tự động · Tách khỏi chi phí quyết toán
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Người giữ tạm ứng: <strong className="text-slate-900">{adv.holderName || adv.createdByName}</strong> · Ngày chi / cần chi:{' '}
                      <span className="font-mono-tabular">
                        {formatDateVN(adv.disbursedDate || adv.neededDate)}
                      </span>
                      {adv.note && ` · Ghi chú: ${adv.note}`}
                    </div>
                    {(adv.requestAttachments ?? []).length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {(adv.requestAttachments ?? []).map((att) => (
                          <a
                            key={att.id}
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {att.name}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-[11px] text-slate-500 block">
                      Đề xuất tạm ứng
                    </span>
                    <span className="font-mono-tabular font-bold text-sm text-slate-900">
                      {formatVND(adv.requestedAmount)}
                    </span>
                  </div>
                </div>

                {/* PM Rejection info */}
                {adv.status === 'REJECTED_BY_PM' && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                    <strong>Đã từ chối bởi {adv.pmReviewedByName}:</strong>{' '}
                    {adv.pmRejectionReason || 'Không đạt điều kiện phê duyệt.'}
                  </div>
                )}

                {/* Step 2: PM / Director approval controls */}
                {adv.status === 'PENDING_PM_APPROVAL' && canApprove && onReviewSiteAdvance && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-amber-950 font-semibold">
                      Đề xuất tạm ứng đang chờ PM phụ trách / Giám đốc phê duyệt trước khi Kế toán giải ngân.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {rejectingId === adv.id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rejectReasonMap[adv.id] ?? ''}
                            onChange={(e) =>
                              setRejectReasonMap((m) => ({
                                ...m,
                                [adv.id]: e.target.value,
                              }))
                            }
                            placeholder="Nhập lý do từ chối..."
                            className="px-2.5 py-1.5 rounded border border-rose-300 bg-white text-xs"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyAdvanceId(adv.id);
                              const res = await onReviewSiteAdvance(
                                project.id,
                                adv.id,
                                'REJECT',
                                rejectReasonMap[adv.id] ?? ''
                              );
                              setBusyAdvanceId(null);
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text: res.error || 'Không thể từ chối đề xuất.',
                                });
                                return;
                              }
                              setRejectingId(null);
                            }}
                            className="px-3 py-1.5 rounded bg-rose-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Xác nhận từ chối
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectingId(null)}
                            className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setRejectingId(adv.id)}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Từ chối
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyAdvanceId(adv.id);
                              const res = await onReviewSiteAdvance(
                                project.id,
                                adv.id,
                                'APPROVE'
                              );
                              setBusyAdvanceId(null);
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text: res.error || 'Không thể phê duyệt tạm ứng.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: 'Đã duyệt đề xuất tạm ứng và chuyển sang Kế toán giải ngân.',
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Phê duyệt đề xuất</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Step 3: Accountant Disbursement controls */}
                {adv.status === 'APPROVED_WAITING_ACCOUNTANT' && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-2.5">
                    <div className="text-blue-950 font-semibold">
                      PM {adv.pmReviewedByName} đã duyệt ·{' '}
                      {canDisburseOrReconcile
                        ? 'Kế toán nhập số tiền thực chi tạm ứng và chứng từ UNC để mở theo dõi hoàn ứng:'
                        : 'Đang chờ Kế toán giải ngân tạm ứng.'}
                    </div>

                    {canDisburseOrReconcile && onDisburseSiteAdvance && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Số tiền thực chi (VNĐ) *
                          </label>
                          <CurrencyInput
                            value={disburseDraft.disbursedAmount}
                            onChangeValue={(val) =>
                              setDisburseDraftMap((m) => ({
                                ...m,
                                [adv.id]: {
                                  ...disburseDraft,
                                  disbursedAmount: val,
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Ngày chi *
                          </label>
                          <input
                            type="date"
                            value={disburseDraft.disbursedDate}
                            onChange={(e) =>
                              setDisburseDraftMap((m) => ({
                                ...m,
                                [adv.id]: {
                                  ...disburseDraft,
                                  disbursedDate: e.target.value,
                                },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Số chứng từ / UNC
                          </label>
                          <input
                            type="text"
                            value={disburseDraft.voucherNumber}
                            onChange={(e) =>
                              setDisburseDraftMap((m) => ({
                                ...m,
                                [adv.id]: {
                                  ...disburseDraft,
                                  voucherNumber: e.target.value,
                                },
                              }))
                            }
                            placeholder="VD: UNC-105"
                            className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                          />
                        </div>
                        <div>
                          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            <span className="truncate max-w-[140px]">
                              {uploadingUncId === adv.id
                                ? 'Đang tải...'
                                : disburseDraft.voucherName || 'Đính kèm UNC'}
                            </span>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void handleUploadDisburseUnc(
                                  adv,
                                  e.target.files?.[0]
                                )
                              }
                              className="hidden"
                            />
                          </label>
                        </div>
                        <div>
                          <button
                            type="button"
                            disabled={isBusy || uploadingUncId === adv.id}
                            onClick={async () => {
                              setBusyAdvanceId(adv.id);
                              const res = await onDisburseSiteAdvance(
                                project.id,
                                adv.id,
                                {
                                  disbursedAmount:
                                    disburseDraft.disbursedAmount,
                                  disbursedDate: disburseDraft.disbursedDate,
                                  voucherNumber: disburseDraft.voucherNumber,
                                  voucherUrl: disburseDraft.voucherUrl,
                                  voucherName: disburseDraft.voucherName,
                                }
                              );
                              setBusyAdvanceId(null);
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text:
                                    res.error ||
                                    'Không thể xác nhận giải ngân tạm ứng.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: `Đã xác nhận giải ngân tạm ứng ${formatVND(
                                    disburseDraft.disbursedAmount
                                  )} và mở theo dõi hoàn ứng.`,
                                });
                              }
                            }}
                            className="w-full px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Xác nhận đã chi tạm ứng
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Step 4: Settlement & Reconciliation Tracker */}
                {isDisbursedOrBeyond && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Đã giải ngân tạm ứng
                        </span>
                        <span className="font-mono-tabular font-bold text-blue-900">
                          {formatVND(summary.disbursedAmount)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          {adv.disbursedDate ? formatDateVN(adv.disbursedDate) : '—'}
                          {adv.disbursedVoucherNumber
                            ? ` · ${adv.disbursedVoucherNumber}`
                            : ''}
                          {adv.disbursedVoucherUrl && (
                            <>
                              {' '}
                              ·{' '}
                              <a
                                href={adv.disbursedVoucherUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-700 hover:underline font-semibold"
                              >
                                Xem UNC
                              </a>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Chi qua PO tạm ứng ({summary.linkedPoItems.length} đơn/khoản)
                        </span>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {formatVND(summary.linkedPoSpent)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          Tự động cộng từ PO &amp; khoản chi Tạm ứng công trường
                        </span>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Tổng bảng kê chi lẻ ({summary.expenseItemsCount} dòng)
                        </span>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {formatVND(summary.manualSpentAmount)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          Tự động cộng từ Bảng kê chi lẻ bên dưới
                        </span>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Tổng đã chi thực tế
                        </span>
                        <span className="font-mono-tabular font-bold text-emerald-700">
                          {formatVND(summary.totalActualSpent)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          PO tạm ứng + Bảng kê chi lẻ
                        </span>
                      </div>
                    </div>

                    {/* Pending PM Advance Approval Proposals linked to this advance */}
                    {(() => {
                      const pendingForThisAdv = (project.fieldPoProposals ?? []).filter(
                        (p) => {
                          if (
                            p.status !== 'PENDING_PM_APPROVAL' &&
                            p.status !== 'PENDING_PM_ADVANCE_APPROVAL'
                          ) {
                            return false;
                          }
                          if (!isFieldProposalPaidFromSiteAdvance(p)) return false;
                          if (p.linkedAdvanceId) return p.linkedAdvanceId === adv.id;
                          return (
                            resolveTargetAdvanceIdForUnlinkedItem(
                              allAdvances,
                              p.createdById
                            ) === adv.id
                          );
                        }
                      );
                      if (pendingForThisAdv.length === 0) return null;
                      return (
                        <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 space-y-2">
                          <div className="text-[11px] font-bold text-amber-950 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                            <span>
                              Chờ PM duyệt trừ tạm ứng ({pendingForThisAdv.length} đề xuất từ Giám sát)
                            </span>
                          </div>
                          <div className="space-y-2">
                            {pendingForThisAdv.map((prop) => {
                              const isPropBusy = busyProposalId === prop.id;
                              return (
                                <div
                                  key={prop.id}
                                  data-testid={`pm-advance-proposal-card-${prop.id}`}
                                  className="rounded-lg border border-amber-200 bg-white p-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[11px]"
                                >
                                  <div className="space-y-0.5 min-w-0">
                                    <div className="font-bold text-slate-900">
                                      {prop.partnerName} ·{' '}
                                      <span className="font-mono-tabular text-blue-900">
                                        {formatVND(prop.amount)}
                                      </span>
                                    </div>
                                    <div className="text-slate-600">
                                      {prop.workScope} · Người gửi: {prop.createdByName} · SĐT:{' '}
                                      {prop.phone}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                      {prop.idCardFrontUrl && (
                                        <a
                                          href={prop.idCardFrontUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-blue-700 hover:underline font-semibold inline-flex items-center gap-0.5"
                                        >
                                          <ExternalLink className="w-3 h-3" /> CCCD mặt trước
                                        </a>
                                      )}
                                      {prop.idCardBackUrl && (
                                        <a
                                          href={prop.idCardBackUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-blue-700 hover:underline font-semibold inline-flex items-center gap-0.5"
                                        >
                                          <ExternalLink className="w-3 h-3" /> CCCD mặt sau
                                        </a>
                                      )}
                                    </div>
                                  </div>

                                  {canApprove && onReviewFieldPoProposalAdvance ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={isPropBusy}
                                        data-testid={`pm-approve-adv-prop-${prop.id}`}
                                        onClick={async () => {
                                          setBusyProposalId(prop.id);
                                          const res = await onReviewFieldPoProposalAdvance(
                                            project.id,
                                            prop.id,
                                            'APPROVE_ADVANCE'
                                          );
                                          setBusyProposalId(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text: res.error || 'Không thể duyệt chi từ tạm ứng.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã duyệt chi ${formatVND(prop.amount)} từ quỹ tạm ứng và thông báo Purchasing lập PO lưu hồ sơ (không lập ĐNTT).`,
                                            });
                                          }
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                                      >
                                        Duyệt chi từ tạm ứng
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isPropBusy}
                                        data-testid={`pm-redirect-adv-prop-${prop.id}`}
                                        onClick={async () => {
                                          setBusyProposalId(prop.id);
                                          const res = await onReviewFieldPoProposalAdvance(
                                            project.id,
                                            prop.id,
                                            'REDIRECT_TO_NEW_FUND'
                                          );
                                          setBusyProposalId(null);
                                          if (!res.ok) {
                                            setFeedback({
                                              type: 'err',
                                              text:
                                                res.error ||
                                                'Không thể chuyển đề xuất sang Purchasing.',
                                            });
                                          } else {
                                            setFeedback({
                                              type: 'ok',
                                              text: `Đã từ chối dùng quỹ tạm ứng và đẩy thẳng "${prop.partnerName}" sang Purchasing lập PO & ĐNTT (Nguồn mới).`,
                                            });
                                          }
                                        }}
                                        className="px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                                      >
                                        Từ chối dùng quỹ tạm ứng (Chuyển Purchasing đi tiền mới)
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="px-2 py-1 rounded bg-amber-100 text-amber-900 font-semibold">
                                      Chờ PM duyệt trừ tạm ứng
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Linked Site-Advance POs / Approved Proposals / Expenses / KT-02 */}
                    {summary.linkedPoItems.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-800">
                          <div className="flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-blue-700" />
                            <span>
                              Danh sách PO &amp; khoản chi thanh toán bằng nguồn tạm ứng này (
                              {summary.linkedPoItems.length} khoản):
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded">
                            Đã tự động trừ vào tạm ứng · Không cộng trùng Tổng Thực Chi
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {summary.linkedPoItems.map((item) => {
                            const sourceMeta =
                              item.source === 'PO'
                                ? { label: 'PO', cls: 'bg-blue-100 text-blue-800' }
                                : item.source === 'PROPOSAL'
                                ? { label: 'Đề xuất', cls: 'bg-indigo-100 text-indigo-800' }
                                : item.source === 'EXPENSE'
                                ? { label: 'Chi phí', cls: 'bg-teal-100 text-teal-800' }
                                : { label: 'KT-02', cls: 'bg-violet-100 text-violet-800' };
                            return (
                              <div
                                key={`${item.source}-${item.id}`}
                                className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${sourceMeta.cls}`}
                                  >
                                    {sourceMeta.label}
                                  </span>
                                  {item.source === 'PO' && onJumpToPurchaseOrdersTab ? (
                                    <button
                                      type="button"
                                      onClick={() => onJumpToPurchaseOrdersTab(item.id)}
                                      className="font-semibold text-blue-700 hover:underline cursor-pointer text-left"
                                    >
                                      {item.label}
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-slate-900">
                                      {item.label}
                                    </span>
                                  )}
                                  {item.partnerName && item.partnerName !== item.label && (
                                    <span className="text-slate-600">· {item.partnerName}</span>
                                  )}
                                  {item.date && (
                                    <span className="text-slate-500 font-mono-tabular">
                                      · {formatDateVN(item.date)}
                                    </span>
                                  )}
                                  <span className="text-slate-500">({item.statusLabel})</span>
                                  {item.autoLinked && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                      Tự động nhận diện
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono-tabular font-bold text-slate-900 shrink-0">
                                  {formatVND(item.amount)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-700">
                            Tổng chi qua PO / khoản tạm ứng ({summary.linkedPoItems.length} khoản)
                          </span>
                          <span className="font-mono-tabular font-extrabold text-blue-900">
                            {formatVND(summary.linkedPoSpent)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Bảng kê chi tiết các khoản chi lẻ ngoài công trường */}
                    {(() => {
                      const rows = canEditSettlement
                        ? settleDraft.expenseItems
                        : Array.isArray(adv.expenseItems)
                        ? adv.expenseItems
                        : [];
                      const rowsTotal = rows.reduce(
                        (s, it) => s + Math.max(0, Math.round(Number(it.amount) || 0)),
                        0
                      );
                      return (
                        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-900">
                              <Receipt className="w-3.5 h-3.5 text-indigo-700" />
                              <span>
                                Bảng kê chi tiết các khoản chi lẻ ngoài công trường ({rows.length} dòng)
                              </span>
                              {canEditSettlement && draftSaveStatusMap[adv.id] === 'saving' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  Đang lưu...
                                </span>
                              )}
                              {canEditSettlement && draftSaveStatusMap[adv.id] === 'saved' && (
                                <span
                                  data-testid={`petty-cash-saved-badge-${adv.id}`}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700"
                                >
                                  ✓ Đã lưu vào hệ thống
                                </span>
                              )}
                              {canEditSettlement && draftSaveStatusMap[adv.id] === 'error' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700">
                                  Lỗi lưu tự động — nhấn Lưu bảng kê
                                </span>
                              )}
                            </div>
                            {canEditSettlement && (
                              <button
                                type="button"
                                data-testid={`add-petty-cash-row-${adv.id}`}
                                onClick={() =>
                                  updateSettlementExpenseItems(
                                    adv,
                                    (items) => [
                                      ...items,
                                      {
                                        id: `adv-item-${Date.now()}-${Math.random()
                                          .toString(36)
                                          .slice(2, 6)}`,
                                        date: new Date().toISOString().slice(0, 10),
                                        description: '',
                                        amount: 0,
                                      },
                                    ],
                                    'immediate'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Thêm dòng chi lẻ
                              </button>
                            )}
                          </div>

                          {rows.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                              <span>
                                Chưa có dòng chi lẻ nào. Nhấn <strong>+ Thêm dòng chi lẻ</strong> để kê khai từng khoản (xin phép BQL, mua vật tư phụ lẻ, vận chuyển...) — hệ thống tự động lưu vào cơ sở dữ liệu.
                              </span>
                              <span className="font-mono-tabular font-bold text-slate-700">
                                Tổng bảng kê chi lẻ: {formatVND(0)}
                              </span>
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full text-[11px] border-collapse">
                                <thead>
                                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 text-left">
                                    <th className="py-1.5 px-2 font-semibold w-[125px]">Ngày chi</th>
                                    <th className="py-1.5 px-2 font-semibold">Nội dung chi tiêu</th>
                                    <th className="py-1.5 px-2 font-semibold text-right w-[155px]">
                                      Số tiền (VNĐ)
                                    </th>
                                    <th className="py-1.5 px-2 font-semibold w-[195px]">
                                      Ảnh hóa đơn / AI đọc nhanh
                                    </th>
                                    {canEditSettlement && <th className="py-1.5 px-1 w-8"></th>}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {rows.map((row) => {
                                    const rowKey = `${adv.id}:${row.id}`;
                                    const isScanning = scanningRowKey === rowKey;
                                    return (
                                      <tr key={row.id} className="hover:bg-slate-50/60">
                                        <td className="py-1.5 px-2 align-top">
                                          {canEditSettlement ? (
                                            <input
                                              type="date"
                                              value={row.date}
                                              onChange={(e) =>
                                                updateSettlementExpenseItems(adv, (items) =>
                                                  items.map((it) =>
                                                    it.id === row.id
                                                      ? { ...it, date: e.target.value }
                                                      : it
                                                  )
                                                )
                                              }
                                              onBlur={() => void persistSettlementDraft(adv)}
                                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-mono-tabular"
                                            />
                                          ) : (
                                            <span className="font-mono-tabular text-slate-700">
                                              {formatDateVN(row.date)}
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 align-top">
                                          {canEditSettlement ? (
                                            <div className="space-y-0.5">
                                              <input
                                                type="text"
                                                value={row.description}
                                                onChange={(e) =>
                                                  updateSettlementExpenseItems(adv, (items) =>
                                                    items.map((it) =>
                                                      it.id === row.id
                                                        ? { ...it, description: e.target.value }
                                                        : it
                                                    )
                                                  )
                                                }
                                                onBlur={() => void persistSettlementDraft(adv)}
                                                placeholder="VD: Chi tiền xin phép BQL, mua vật tư phụ lẻ..."
                                                className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                                              />
                                              {row.aiExtracted && (
                                                <span className="inline-flex items-center gap-1 text-[10px] text-indigo-700 font-semibold">
                                                  <Sparkles className="w-2.5 h-2.5" /> AI đã đọc từ hóa đơn
                                                </span>
                                              )}
                                            </div>
                                          ) : (
                                            <span className="font-medium text-slate-900">
                                              {row.description}
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 align-top text-right">
                                          {canEditSettlement ? (
                                            <CurrencyInput
                                              value={row.amount}
                                              onChangeValue={(val) =>
                                                updateSettlementExpenseItems(adv, (items) =>
                                                  items.map((it) =>
                                                    it.id === row.id ? { ...it, amount: val } : it
                                                  )
                                                )
                                              }
                                              onBlur={() => void persistSettlementDraft(adv)}
                                              aria-label="Số tiền chi lẻ"
                                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-right font-mono-tabular font-bold"
                                            />
                                          ) : (
                                            <span className="font-mono-tabular font-bold text-slate-900">
                                              {formatVND(row.amount)}
                                            </span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 align-top">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {canEditSettlement && (
                                              <label className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[10px] font-semibold cursor-pointer">
                                                {isScanning ? (
                                                  <>
                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                    <span className="truncate max-w-[140px]">
                                                      {receiptProgressText || 'Đang đọc AI...'}
                                                    </span>
                                                  </>
                                                ) : (
                                                  <>
                                                    <Sparkles className="w-3 h-3" />
                                                    {row.receiptUrl ? 'Đổi ảnh' : 'Tải & AI đọc'}
                                                  </>
                                                )}
                                                <input
                                                  type="file"
                                                  accept="image/*,.pdf,.docx,.doc,.xlsx,.xls"
                                                  disabled={isScanning}
                                                  onChange={(e) =>
                                                    void handleUploadExpenseRowReceipt(
                                                      adv,
                                                      row.id,
                                                      e.target.files?.[0]
                                                    )
                                                  }
                                                  className="hidden"
                                                />
                                              </label>
                                            )}
                                            {row.receiptUrl && (
                                              <a
                                                href={row.receiptUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-0.5 text-blue-700 hover:underline text-[10px] font-semibold truncate max-w-[110px]"
                                                title={row.receiptName || 'Xem hóa đơn'}
                                              >
                                                <ExternalLink className="w-3 h-3 shrink-0" />
                                                <span className="truncate">
                                                  {row.receiptName || 'Hóa đơn'}
                                                </span>
                                              </a>
                                            )}
                                          </div>
                                        </td>
                                        {canEditSettlement && (
                                          <td className="py-1.5 px-1 align-top text-center">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateSettlementExpenseItems(
                                                  adv,
                                                  (items) => items.filter((it) => it.id !== row.id),
                                                  'immediate'
                                                )
                                              }
                                              title="Xóa dòng chi lẻ"
                                              className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </td>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                                <tfoot>
                                  <tr className="border-t-2 border-slate-200 bg-indigo-50/50">
                                    <td
                                      colSpan={2}
                                      className="py-2 px-2 font-bold text-slate-800"
                                    >
                                      Tổng bảng kê chi lẻ ({rows.length} dòng)
                                    </td>
                                    <td className="py-2 px-2 text-right font-mono-tabular font-extrabold text-indigo-900">
                                      {formatVND(rowsTotal)}
                                    </td>
                                    <td colSpan={canEditSettlement ? 2 : 1}></td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Settlement Attachments (General multi-receipt) & Save / Submit buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditSettlement && (
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                            <Receipt className="w-3.5 h-3.5" />
                            <span>
                              {uploadingReceiptId === adv.id
                                ? 'Đang tải hóa đơn...'
                                : '+ Đính kèm thêm ảnh hóa đơn chung của đợt hoàn ứng'}
                            </span>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void handleUploadSettlementReceipt(
                                  adv,
                                  e.target.files?.[0]
                                )
                              }
                              className="hidden"
                            />
                          </label>
                        )}
                        {(canEditSettlement
                          ? settleDraft.attachments
                          : (adv.settlementAttachments ?? [])
                        ).map((att) => (
                          <a
                            key={att.id}
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 text-blue-700 hover:underline font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {att.name}
                          </a>
                        ))}
                      </div>

                      {canEditSettlement && (onSubmitSiteAdvanceSettlement || onSaveSiteAdvanceDraft) && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={settleDraft.note}
                            onChange={(e) => {
                              const nextDraft: SettlementDraftState = {
                                ...settleDraft,
                                note: e.target.value,
                              };
                              latestDraftRef.current[adv.id] = nextDraft;
                              setSettlementDraftMap((m) => ({
                                ...m,
                                [adv.id]: nextDraft,
                              }));
                              scheduleAutoSaveDraft(adv, nextDraft);
                            }}
                            onBlur={() => void persistSettlementDraft(adv)}
                            placeholder="Ghi chú hoàn ứng..."
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                          {onSaveSiteAdvanceDraft && (
                            <button
                              type="button"
                              data-testid={`save-petty-cash-draft-${adv.id}`}
                              disabled={
                                isBusy ||
                                draftSaveStatusMap[adv.id] === 'saving' ||
                                uploadingReceiptId === adv.id ||
                                Boolean(scanningRowKey?.startsWith(`${adv.id}:`))
                              }
                              onClick={() => void persistSettlementDraft(adv, settleDraft, true)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-900 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {draftSaveStatusMap[adv.id] === 'saving' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              💾 Lưu bảng kê
                            </button>
                          )}
                          {onSubmitSiteAdvanceSettlement && (
                            <button
                              type="button"
                              disabled={
                                isBusy ||
                                uploadingReceiptId === adv.id ||
                                Boolean(scanningRowKey?.startsWith(`${adv.id}:`))
                              }
                              onClick={async () => {
                                if (isBusy || settlingAdvanceRef.current) return;
                                settlingAdvanceRef.current = true;
                                setBusyAdvanceId(adv.id);
                                if (autoSaveTimersRef.current[adv.id]) {
                                  clearTimeout(autoSaveTimersRef.current[adv.id]);
                                  delete autoSaveTimersRef.current[adv.id];
                                }
                                try {
                                  const res = await onSubmitSiteAdvanceSettlement(
                                    project.id,
                                    adv.id,
                                    {
                                      manualSpentAmount: draftItemsSum,
                                      expenseItems: settleDraft.expenseItems,
                                      attachments: settleDraft.attachments,
                                      note: settleDraft.note,
                                    }
                                  );
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text:
                                        res.error ||
                                        'Không thể gửi hồ sơ hoàn ứng.',
                                    });
                                  } else {
                                    setDraftSaveStatusMap((prev) => ({
                                      ...prev,
                                      [adv.id]: 'saved',
                                    }));
                                    setFeedback({
                                      type: 'ok',
                                      text: 'Đã lưu bảng kê và gửi hồ sơ hoàn ứng để Kế toán và Giám đốc đối soát.',
                                    });
                                  }
                                } finally {
                                  settlingAdvanceRef.current = false;
                                  setBusyAdvanceId(null);
                                }
                              }}
                              className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {isBusy ? 'Đang gửi...' : 'Gửi hồ sơ hoàn ứng'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Difference Reconciliation Banner & Accountant Final Actual Spent Verification */}
                    {adv.status !== 'SETTLED' ? (() => {
                      const canAcctVerify =
                        canDisburseOrReconcile && adv.status === 'SETTLEMENT_SUBMITTED';
                      const confirmedFinalSpent =
                        canAcctVerify && finalActualSpentMap[adv.id] !== undefined
                          ? Math.max(0, Math.round(finalActualSpentMap[adv.id]))
                          : summary.totalActualSpent;
                      const effectiveDiff = summary.disbursedAmount - confirmedFinalSpent;
                      const effectiveSurplus = effectiveDiff > 0 ? effectiveDiff : 0;
                      const effectiveShortage = effectiveDiff < 0 ? Math.abs(effectiveDiff) : 0;

                      const syncConfirmedSpentIfNeeded = async () => {
                        if (
                          !onSaveSiteAdvanceDraft ||
                          confirmedFinalSpent === summary.totalActualSpent
                        ) {
                          return;
                        }
                        const delta = confirmedFinalSpent - summary.linkedPoSpent;
                        const nextManual = Math.max(0, Math.round(delta));
                        const baseItems = settleDraft.expenseItems;
                        const adjItemId = `adv-acct-confirm-${adv.id}`;
                        const existingWithoutAdj = baseItems.filter((it) => it.id !== adjItemId);
                        const existingSum = existingWithoutAdj.reduce(
                          (s, it) => s + Math.max(0, Math.round(Number(it.amount) || 0)),
                          0
                        );
                        const diffToAdd = nextManual - existingSum;
                        const nextItems =
                          diffToAdd === 0
                            ? existingWithoutAdj
                            : [
                                ...existingWithoutAdj,
                                {
                                  id: adjItemId,
                                  date: new Date().toISOString().slice(0, 10),
                                  description: 'Điều chỉnh chốt thực chi sau Kế toán kiểm tra hóa đơn',
                                  amount: Math.max(0, diffToAdd),
                                },
                              ];
                        await onSaveSiteAdvanceDraft(project.id, adv.id, {
                          manualSpentAmount: nextManual,
                          expenseItems: nextItems,
                          attachments: settleDraft.attachments,
                          note: settleDraft.note,
                        });
                      };

                      const handleProposeShortageDntt = async () => {
                        if (effectiveShortage <= 0) return;
                        setBusyAdvanceId(adv.id);
                        await syncConfirmedSpentIfNeeded();

                        const eligiblePo = (project.purchaseOrders ?? []).find(
                          (p) =>
                            p.status !== 'CANCELLED' &&
                            (p.linkedAdvanceId === adv.id ||
                              (summary.linkedPoItems ?? []).some(
                                (it) => it.source === 'PO' && it.id === p.id
                              ))
                        );

                        if (eligiblePo && onCreateAdHocPaymentRequest) {
                          const dnttRes = await onCreateAdHocPaymentRequest(
                            project.id,
                            eligiblePo.id,
                            {
                              label: `Chi bổ sung hoàn ứng công trường (${adv.code || adv.id})`,
                              amount: effectiveShortage,
                              reason: `Kế toán chốt thực chi ${formatVND(confirmedFinalSpent)} > tạm ứng ${formatVND(summary.disbursedAmount)}. Chi bổ sung phần thiếu ${formatVND(effectiveShortage)}.`,
                            }
                          );
                          if (!dnttRes.ok) {
                            setBusyAdvanceId(null);
                            setFeedback({
                              type: 'err',
                              text:
                                dnttRes.error ||
                                'Không thể tạo ĐNTT chi bổ sung cho phần thiếu tạm ứng.',
                            });
                            return;
                          }
                          if (onReconcileSiteAdvance) {
                            await onReconcileSiteAdvance(
                              project.id,
                              adv.id,
                              'PM_APPROVE_OVERAGE',
                              `Đã đề xuất chi bổ sung bằng ĐNTT ${formatVND(effectiveShortage)} (Thực chi chốt: ${formatVND(confirmedFinalSpent)})`
                            );
                          }
                          setBusyAdvanceId(null);
                          setFeedback({
                            type: 'ok',
                            text: `Đã tạo ĐNTT chi bổ sung ${formatVND(effectiveShortage)} cho phần thiếu tạm ứng và chuyển vào luồng duyệt ĐNTT.`,
                          });
                          return;
                        }

                        if (onReconcileSiteAdvance) {
                          const recRes = await onReconcileSiteAdvance(
                            project.id,
                            adv.id,
                            'PM_APPROVE_OVERAGE',
                            `Đề xuất chi bổ sung bằng ĐNTT: ${formatVND(effectiveShortage)} (Thực chi chốt: ${formatVND(confirmedFinalSpent)} · Tạm ứng: ${formatVND(summary.disbursedAmount)})`
                          );
                          setBusyAdvanceId(null);
                          if (!recRes.ok) {
                            setFeedback({
                              type: 'err',
                              text:
                                recRes.error ||
                                'Không thể gửi đề xuất chi bổ sung.',
                            });
                            return;
                          }
                        } else {
                          setBusyAdvanceId(null);
                        }
                        setFeedback({
                          type: 'ok',
                          text: `Đã ghi nhận thực chi chốt ${formatVND(confirmedFinalSpent)} và lập đề xuất chi bổ sung bằng ĐNTT (${formatVND(effectiveShortage)}). Vui lòng mở Tab ĐNTT để trình duyệt chi bổ sung.`,
                        });
                      };

                      return (
                      <div
                        className={`rounded-xl border p-3.5 space-y-3 ${
                          effectiveDiff > 0
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                            : effectiveDiff < 0
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        }`}
                      >
                        {canAcctVerify && (
                          <div className="rounded-lg border border-blue-200 bg-white p-3 flex flex-wrap items-end justify-between gap-3">
                            <div className="space-y-1 min-w-[220px]">
                              <label className="block text-[11px] font-bold text-blue-950">
                                Thực chi chốt sau Kế toán kiểm tra chứng từ (VNĐ)
                              </label>
                              <CurrencyInput
                                value={confirmedFinalSpent}
                                onChangeValue={(val) =>
                                  setFinalActualSpentMap((prev) => ({
                                    ...prev,
                                    [adv.id]: Math.max(0, Math.round(val)),
                                  }))
                                }
                                data-testid={`site-advance-final-spent-input-${adv.id}`}
                                className="w-full sm:w-56 px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white font-mono-tabular font-extrabold text-slate-900"
                              />
                            </div>
                            <div className="text-[11px] font-semibold text-slate-700 space-y-0.5 text-right">
                              <div>
                                Đã tạm ứng:{' '}
                                <span className="font-mono-tabular font-bold text-blue-900">
                                  {formatVND(summary.disbursedAmount)}
                                </span>
                              </div>
                              <div>
                                Chênh lệch (Thực chi − Tạm ứng):{' '}
                                <span
                                  className={`font-mono-tabular font-extrabold ${
                                    effectiveShortage > 0
                                      ? 'text-rose-700'
                                      : effectiveSurplus > 0
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {effectiveShortage > 0
                                    ? `+${formatVND(effectiveShortage)} (Chi vượt / thiếu)`
                                    : effectiveSurplus > 0
                                    ? `-${formatVND(effectiveSurplus)} (Dư tiền thừa)`
                                    : '0 đ (Khớp)'}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-2 font-semibold">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            {effectiveDiff > 0 && (
                              <div>
                                💰 Số tiền thừa phải hoàn trả công ty:{' '}
                                <span className="font-mono-tabular font-extrabold text-emerald-800">
                                  {formatVND(effectiveSurplus)}
                                </span>
                                <span className="block text-[11px] font-normal text-emerald-800 mt-0.5">
                                  (Tạm ứng {formatVND(summary.disbursedAmount)} − Thực chi chốt{' '}
                                  {formatVND(confirmedFinalSpent)})
                                </span>
                              </div>
                            )}
                            {effectiveDiff < 0 && (
                              <div>
                                ⚠️ Chi vượt tạm ứng (Cần chi bổ sung bằng ĐNTT):{' '}
                                <span className="font-mono-tabular font-extrabold text-rose-700">
                                  {formatVND(effectiveShortage)}
                                </span>
                                <span className="block text-[11px] font-normal text-amber-900 mt-0.5">
                                  (Thực chi chốt {formatVND(confirmedFinalSpent)} − Tạm ứng{' '}
                                  {formatVND(summary.disbursedAmount)})
                                  {adv.reconciliationAction === 'OVERAGE_PM_APPROVED' &&
                                    ` · ✓ Đã đề xuất / duyệt chi bổ sung`}
                                </span>
                              </div>
                            )}
                            {effectiveDiff === 0 && (
                              <span>
                                Khớp số dư hoàn ứng (0 ₫) — Sẵn sàng chốt hoàn ứng
                              </span>
                            )}
                          </div>
                        </div>

                        {onReconcileSiteAdvance && (
                          <div className="flex flex-wrap items-center gap-2">
                            {effectiveDiff > 0 &&
                              canDisburseOrReconcile &&
                              adv.status === 'SETTLEMENT_SUBMITTED' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  data-testid={`site-advance-confirm-surplus-${adv.id}`}
                                  onClick={async () => {
                                    setBusyAdvanceId(adv.id);
                                    await syncConfirmedSpentIfNeeded();
                                    const res = await onReconcileSiteAdvance(
                                      project.id,
                                      adv.id,
                                      'CONFIRM_SURPLUS_RETURNED',
                                      `Kế toán xác nhận đã nhận tiền thừa ${formatVND(effectiveSurplus)} (Thực chi chốt: ${formatVND(confirmedFinalSpent)})`
                                    );
                                    setBusyAdvanceId(null);
                                    if (!res.ok) {
                                      setFeedback({
                                        type: 'err',
                                        text:
                                          res.error ||
                                          'Không thể xác nhận đã nhận tiền thừa.',
                                      });
                                    } else {
                                      setFeedback({
                                        type: 'ok',
                                        text: `Đã xác nhận nhận tiền thừa ${formatVND(effectiveSurplus)} và cập nhật thực chi chốt ${formatVND(confirmedFinalSpent)} vào dự án.`,
                                      });
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  ✅ Xác nhận đã nhận tiền thừa ({formatVND(effectiveSurplus)})
                                </button>
                              )}

                            {effectiveDiff < 0 &&
                              adv.status === 'SETTLEMENT_SUBMITTED' &&
                              canDisburseOrReconcile && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  data-testid={`site-advance-propose-shortage-dntt-${adv.id}`}
                                  onClick={() => void handleProposeShortageDntt()}
                                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  💰 Đề xuất chi bổ sung bằng ĐNTT ({formatVND(effectiveShortage)})
                                </button>
                              )}

                            {effectiveDiff < 0 &&
                              adv.status === 'SETTLEMENT_SUBMITTED' &&
                              adv.reconciliationAction !== 'OVERAGE_PM_APPROVED' &&
                              currentUser.role === 'SUPER_ADMIN' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    setBusyAdvanceId(adv.id);
                                    const res = await onReconcileSiteAdvance(
                                      project.id,
                                      adv.id,
                                      'PM_APPROVE_OVERAGE'
                                    );
                                    setBusyAdvanceId(null);
                                    if (!res.ok) {
                                      setFeedback({
                                        type: 'err',
                                        text:
                                          res.error ||
                                          'Không thể duyệt chi bổ sung.',
                                      });
                                    } else {
                                      setFeedback({
                                        type: 'ok',
                                        text: 'Giám đốc đã duyệt chi bổ sung phần vượt tạm ứng — chuyển Kế toán thanh toán.',
                                      });
                                    }
                                  }}
                                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Duyệt chi bổ sung
                                </button>
                              )}

                            {effectiveDiff < 0 &&
                              adv.status === 'SETTLEMENT_SUBMITTED' &&
                              adv.reconciliationAction === 'OVERAGE_PM_APPROVED' &&
                              canDisburseOrReconcile && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    setBusyAdvanceId(adv.id);
                                    await syncConfirmedSpentIfNeeded();
                                    const res = await onReconcileSiteAdvance(
                                      project.id,
                                      adv.id,
                                      'CONFIRM_OVERAGE_PAID'
                                    );
                                    setBusyAdvanceId(null);
                                    if (!res.ok) {
                                      setFeedback({
                                        type: 'err',
                                        text:
                                          res.error ||
                                          'Không thể xác nhận thanh toán bổ sung.',
                                      });
                                    } else {
                                      setFeedback({
                                        type: 'ok',
                                        text: 'Kế toán đã thanh toán bổ sung phần vượt tạm ứng và chốt hoàn ứng.',
                                      });
                                    }
                                  }}
                                  className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Đã thanh toán bổ sung
                                </button>
                              )}

                            {effectiveDiff === 0 && canDisburseOrReconcile && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setBusyAdvanceId(adv.id);
                                  await syncConfirmedSpentIfNeeded();
                                  const res = await onReconcileSiteAdvance(
                                    project.id,
                                    adv.id,
                                    'CONFIRM_EXACT_SETTLED'
                                  );
                                  setBusyAdvanceId(null);
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text:
                                        res.error ||
                                        'Không thể chốt hoàn ứng.',
                                    });
                                  } else {
                                    setFeedback({
                                      type: 'ok',
                                      text: 'Đã xác nhận hoàn ứng đủ và tất toán khoản tạm ứng.',
                                    });
                                  }
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Xác nhận hoàn ứng đủ
                              </button>
                            )}
                          </div>
                        )}
                        </div>
                      </div>
                      );
                    })() : (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900 font-semibold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          Đã hoàn ứng xong bởi {adv.settledByName} (
                          {adv.settledAt ? formatDateVN(adv.settledAt.slice(0, 10)) : ''}
                          ) · Thực chi chốt:{' '}
                          <span className="font-mono-tabular">
                            {formatVND(summary.totalActualSpent)}
                          </span>
                          {adv.reconciliationAction === 'SURPLUS_RETURNED' &&
                            ` · Đã thu hồi tiền thừa ${formatVND(summary.surplusAmount)}`}
                          {adv.reconciliationAction === 'OVERAGE_PAID' &&
                            ` · Đã thanh toán bổ sung ${formatVND(summary.overageAmount)}`}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showFieldProposalModal && onCreateFieldPoProposal && (
        <FieldPoProposalModal
          project={project}
          currentUser={currentUser}
          onClose={() => setShowFieldProposalModal(false)}
          onSubmit={async (payload) => {
            const res = await onCreateFieldPoProposal(project.id, payload);
            if (res.ok) {
              setFeedback({
                type: 'ok',
                text: payload.isPaidFromAdvance
                  ? 'Đã gửi phiếu đề xuất chi từ quỹ tạm ứng tới PM phụ trách chính phê duyệt.'
                  : 'Đã đẩy thẳng đề xuất nguồn tiền mới sang Purchasing lập PO & ĐNTT.',
              });
            }
            return res;
          }}
        />
      )}
    </div>
  );
};
