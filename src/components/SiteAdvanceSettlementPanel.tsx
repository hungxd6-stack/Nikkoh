import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Plus,
  Receipt,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  Project,
  SiteAdvanceAttachment,
  SiteAdvanceRequest,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  canApproveSiteAdvance,
  canCreateSiteAdvanceRequest,
  canDisburseOrReconcileSiteAdvance,
  isRestrictedExpensesTabViewer,
} from '../utils/permissions';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  computeAdvanceReconciliation,
  CreateSiteAdvancePayload,
  DisburseSiteAdvancePayload,
  SubmitSiteAdvanceSettlementPayload,
} from '../utils/siteSupervisorWorkflow';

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
}

export const SiteAdvanceSettlementPanel: React.FC<
  SiteAdvanceSettlementPanelProps
> = ({
  project,
  currentUser,
  onCreateSiteAdvance,
  onReviewSiteAdvance,
  onDisburseSiteAdvance,
  onSubmitSiteAdvanceSettlement,
  onReconcileSiteAdvance,
  onJumpToPurchaseOrdersTab,
}) => {
  const isGroup3PersonalView = isRestrictedExpensesTabViewer(currentUser, project);
  const canCreateRequest = canCreateSiteAdvanceRequest(currentUser, project);
  const canApprove = canApproveSiteAdvance(currentUser, project);
  const canDisburseOrReconcile = canDisburseOrReconcileSiteAdvance(
    currentUser,
    project
  );

  const visibleAdvances = useMemo(() => {
    const all = project.siteAdvances ?? [];
    if (isGroup3PersonalView) {
      return all.filter((a) => a.createdById === currentUser.id);
    }
    return all;
  }, [project.siteAdvances, isGroup3PersonalView, currentUser.id]);

  // Create Advance Modal state
  const [showCreateForm, setShowCreateForm] = useState(false);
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
  const [settlementDraftMap, setSettlementDraftMap] = useState<
    Record<
      string,
      {
        manualSpentAmount: number;
        note: string;
        attachments: SiteAdvanceAttachment[];
      }
    >
  >({});
  const [uploadingReceiptId, setUploadingReceiptId] = useState<string | null>(
    null
  );
  const [busyAdvanceId, setBusyAdvanceId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const getDisburseDraft = (adv: SiteAdvanceRequest) =>
    disburseDraftMap[adv.id] ?? {
      disbursedAmount: adv.requestedAmount,
      disbursedDate: new Date().toISOString().slice(0, 10),
      voucherNumber: '',
    };

  const getSettlementDraft = (adv: SiteAdvanceRequest) =>
    settlementDraftMap[adv.id] ?? {
      manualSpentAmount: adv.manualSpentAmount ?? 0,
      note: adv.settlementNote ?? '',
      attachments: adv.settlementAttachments ?? [],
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
    if (!onCreateSiteAdvance) return;
    setFeedback(null);
    setCreating(true);
    const res = await onCreateSiteAdvance(project.id, {
      description: description.trim(),
      requestedAmount: Math.round(requestedAmount),
      neededDate,
      note: requestNote.trim(),
      requestAttachments,
    });
    setCreating(false);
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
    setSettlementDraftMap((m) => ({
      ...m,
      [adv.id]: {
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
      },
    }));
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
            Đã gửi hồ sơ hoàn ứng — Chờ đối soát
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
              <input
                type="number"
                min={1}
                step={1}
                required
                value={requestedAmount || ''}
                onChange={(e) =>
                  setRequestedAmount(
                    Math.max(0, Math.round(Number(e.target.value) || 0))
                  )
                }
                placeholder="VD: 15000000"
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
      {visibleAdvances.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          Chưa có khoản tạm ứng công trường nào được tạo trong dự án này.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleAdvances.map((adv) => {
            const disburseDraft = getDisburseDraft(adv);
            const settleDraft = getSettlementDraft(adv);
            const isDisbursedOrBeyond =
              adv.status === 'DISBURSED_OPEN' ||
              adv.status === 'SETTLEMENT_SUBMITTED' ||
              adv.status === 'SETTLED';
            const isOwnerOrMgr =
              adv.createdById === currentUser.id ||
              currentUser.role === 'SUPER_ADMIN' ||
              currentUser.role === 'PROJECT_DIRECTOR' ||
              (currentUser.role === 'PM' && project.leadPmId === currentUser.id);
            const canEditSettlement =
              (adv.status === 'DISBURSED_OPEN' ||
                adv.status === 'SETTLEMENT_SUBMITTED') &&
              isOwnerOrMgr;

            const effectiveCandidate: SiteAdvanceRequest = canEditSettlement
              ? {
                  ...adv,
                  manualSpentAmount: settleDraft.manualSpentAmount,
                  settlementAttachments: settleDraft.attachments,
                  settlementNote: settleDraft.note,
                }
              : adv;
            const summary = computeAdvanceReconciliation(
              effectiveCandidate,
              project
            );
            const isBusy = busyAdvanceId === adv.id;

            return (
              <div
                key={adv.id}
                id={`alert-target-site-advance-${adv.id}`}
                data-testid={`site-advance-card-${adv.id}`}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">
                        {adv.description}
                      </span>
                      {renderStatusBadge(adv.status)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Người đề xuất: <strong>{adv.createdByName}</strong> · Ngày cần chi:{' '}
                      <span className="font-mono-tabular">
                        {formatDateVN(adv.neededDate)}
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
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={disburseDraft.disbursedAmount}
                            onChange={(e) =>
                              setDisburseDraftMap((m) => ({
                                ...m,
                                [adv.id]: {
                                  ...disburseDraft,
                                  disbursedAmount: Math.max(
                                    0,
                                    Math.round(Number(e.target.value) || 0)
                                  ),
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
                          Chi qua PO tạm ứng ({summary.linkedPoItems.length})
                        </span>
                        <span className="font-mono-tabular font-bold text-slate-900">
                          {formatVND(summary.linkedPoSpent)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          Tự động cộng từ PO / đề xuất Phương án A
                        </span>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Chi trực tiếp ngoài PO
                        </span>
                        {canEditSettlement ? (
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settleDraft.manualSpentAmount}
                            onChange={(e) =>
                              setSettlementDraftMap((m) => ({
                                ...m,
                                [adv.id]: {
                                  ...settleDraft,
                                  manualSpentAmount: Math.max(
                                    0,
                                    Math.round(Number(e.target.value) || 0)
                                  ),
                                },
                              }))
                            }
                            aria-label="Chi trực tiếp ngoài PO"
                            className="w-full mt-1 px-2 py-1 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                          />
                        ) : (
                          <span className="font-mono-tabular font-bold text-slate-900">
                            {formatVND(summary.manualSpentAmount)}
                          </span>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                        <span className="text-[11px] text-slate-500 block">
                          Tổng đã chi thực tế
                        </span>
                        <span className="font-mono-tabular font-bold text-emerald-700">
                          {formatVND(summary.totalActualSpent)}
                        </span>
                        <span className="block text-[10px] text-slate-500 mt-0.5">
                          PO tạm ứng + Chi trực tiếp
                        </span>
                      </div>
                    </div>

                    {/* Linked Case-A POs / Pending Proposals */}
                    {summary.linkedPoItems.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-blue-700" />
                          <span>
                            Chứng từ Tổ thợ / Vật tư ngoài đã thanh toán bằng nguồn tạm ứng này:
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
                          {summary.linkedPoItems.map((item) => (
                            <div
                              key={item.id}
                              className="py-1 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                {item.source === 'PO' && onJumpToPurchaseOrdersTab ? (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToPurchaseOrdersTab(item.id)}
                                    className="font-semibold text-blue-700 hover:underline cursor-pointer"
                                  >
                                    {item.label}
                                  </button>
                                ) : (
                                  <span className="font-semibold text-slate-900">
                                    {item.label}
                                  </span>
                                )}
                                <span className="text-slate-600">
                                  · {item.partnerName} · ({item.statusLabel})
                                </span>
                              </div>
                              <span className="font-mono-tabular font-bold text-slate-900">
                                {formatVND(item.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Settlement Attachments & Submit button */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditSettlement && (
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                            <Receipt className="w-3.5 h-3.5" />
                            <span>
                              {uploadingReceiptId === adv.id
                                ? 'Đang tải hóa đơn...'
                                : '+ Tải ảnh hóa đơn / chứng từ hoàn ứng'}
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

                      {canEditSettlement && onSubmitSiteAdvanceSettlement && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={settleDraft.note}
                            onChange={(e) =>
                              setSettlementDraftMap((m) => ({
                                ...m,
                                [adv.id]: { ...settleDraft, note: e.target.value },
                              }))
                            }
                            placeholder="Ghi chú hoàn ứng..."
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                          />
                          <button
                            type="button"
                            disabled={isBusy || uploadingReceiptId === adv.id}
                            onClick={async () => {
                              setBusyAdvanceId(adv.id);
                              const res = await onSubmitSiteAdvanceSettlement(
                                project.id,
                                adv.id,
                                {
                                  manualSpentAmount:
                                    settleDraft.manualSpentAmount,
                                  attachments: settleDraft.attachments,
                                  note: settleDraft.note,
                                }
                              );
                              setBusyAdvanceId(null);
                              if (!res.ok) {
                                setFeedback({
                                  type: 'err',
                                  text:
                                    res.error ||
                                    'Không thể gửi hồ sơ hoàn ứng.',
                                });
                              } else {
                                setFeedback({
                                  type: 'ok',
                                  text: 'Đã gửi hồ sơ hoàn ứng để Kế toán và PM đối soát.',
                                });
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Gửi hồ sơ hoàn ứng
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Difference Reconciliation Banner & Actions */}
                    {adv.status !== 'SETTLED' ? (
                      <div
                        className={`rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 ${
                          summary.difference > 0
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : summary.difference < 0
                            ? 'border-rose-200 bg-rose-50 text-rose-950'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        }`}
                      >
                        <div className="flex items-start gap-2 font-semibold">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <div>
                            {summary.difference > 0 && (
                              <span>
                                Dư tạm ứng:{' '}
                                <span className="font-mono-tabular font-bold">
                                  {formatVND(summary.surplusAmount)}
                                </span>{' '}
                                — Giám sát phải hoàn trả lại công ty
                              </span>
                            )}
                            {summary.difference < 0 && (
                              <span>
                                Chi vượt tạm ứng:{' '}
                                <span className="font-mono-tabular font-bold">
                                  {formatVND(summary.overageAmount)}
                                </span>{' '}
                                — Đề nghị thanh toán bổ sung
                                {adv.reconciliationAction === 'OVERAGE_PM_APPROVED' &&
                                  ` (PM ${adv.overageApprovedByName} đã duyệt chi bổ sung)`}
                              </span>
                            )}
                            {summary.difference === 0 && (
                              <span>
                                Khớp số dư hoàn ứng (0 ₫) — Sẵn sàng chốt hoàn ứng
                              </span>
                            )}
                          </div>
                        </div>

                        {onReconcileSiteAdvance && (
                          <div className="flex flex-wrap items-center gap-2">
                            {summary.difference > 0 && canDisburseOrReconcile && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setBusyAdvanceId(adv.id);
                                  const res = await onReconcileSiteAdvance(
                                    project.id,
                                    adv.id,
                                    'CONFIRM_SURPLUS_RETURNED'
                                  );
                                  setBusyAdvanceId(null);
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text:
                                        res.error ||
                                        'Không thể xác nhận thu hồi tiền thừa.',
                                    });
                                  } else {
                                    setFeedback({
                                      type: 'ok',
                                      text: 'Đã xác nhận thu hồi tiền thừa và chốt hoàn ứng.',
                                    });
                                  }
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Đã thu hồi tiền thừa
                              </button>
                            )}

                            {summary.difference < 0 &&
                              adv.reconciliationAction !== 'OVERAGE_PM_APPROVED' &&
                              canApprove && (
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
                                        text: 'PM đã duyệt chi bổ sung phần vượt tạm ứng — chờ Kế toán chi trả.',
                                      });
                                    }
                                  }}
                                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Duyệt chi bổ sung
                                </button>
                              )}

                            {summary.difference < 0 &&
                              canDisburseOrReconcile &&
                              (adv.reconciliationAction === 'OVERAGE_PM_APPROVED' ||
                                currentUser.role === 'SUPER_ADMIN') && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    setBusyAdvanceId(adv.id);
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
                                        text: 'Đã thanh toán bổ sung phần vượt tạm ứng và chốt hoàn ứng.',
                                      });
                                    }
                                  }}
                                  className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  Đã thanh toán bổ sung
                                </button>
                              )}

                            {summary.difference === 0 && canDisburseOrReconcile && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={async () => {
                                  setBusyAdvanceId(adv.id);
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
                    ) : (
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
    </div>
  );
};
