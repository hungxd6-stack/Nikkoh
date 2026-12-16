import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ExpenseItem,
  OtherExpenseAttachment,
  OtherExpenseDnttData,
  OtherExpenseDnttLineItem,
  OtherExpenseFlowType,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../utils/companyInfo';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  buildDefaultDnttForExpense,
  canAccountantProcessOtherExpense,
  canDirectorApproveReimbursementDntt,
  canPmConfirmOtherExpenseDntt,
  getOtherExpenseFlowLabel,
  getOtherExpenseStatusBadge,
  hasValidDirectorDnttApproval,
  hasValidPmDnttConfirmation,
  recomputeDnttTotals,
} from '../utils/otherExpenses';
import { getInternalNikkohStaff } from '../utils/permissions';
import { isSuperAdminIdentity } from '../utils/documentApprovals';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { CurrencyInput } from './CurrencyInput';
import { NikkohLogo } from './NikkohLogo';

interface OtherExpenseDnttModalProps {
  project: Project;
  allProjects: Project[];
  expense: ExpenseItem;
  currentUser: UserAccount;
  users: UserAccount[];
  companyLogoUrl?: string;
  onClose: () => void;
  onSaveDntt: (
    projectId: string,
    expenseId: string,
    dntt: OtherExpenseDnttData,
    uncAttachments: OtherExpenseAttachment[]
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onPmConfirmDntt?: (
    projectId: string,
    expenseId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onTh3CheckDocs?: (
    projectId: string,
    expenseId: string,
    decision: 'NEED_MORE_DOCS' | 'SUBMIT_DNTT_TO_DIRECTOR',
    payload: {
      reason?: string;
      dntt?: OtherExpenseDnttData;
      uncAttachments?: OtherExpenseAttachment[];
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDirectorReviewTh3Dntt?: (
    projectId: string,
    expenseId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onFinalizeOtherExpense?: (
    projectId: string,
    expenseId: string,
    payload: {
      dntt: OtherExpenseDnttData;
      uncAttachments: OtherExpenseAttachment[];
      voucherNo?: string;
      completedDate?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

function formatNumberPlain(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(value) || 0));
}

function splitIsoDate(iso: string): { dd: string; mm: string; yyyy: string } {
  const clean = (iso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  return { dd, mm, yyyy };
}

function isImageAttachment(att: OtherExpenseAttachment): boolean {
  const mime = (att.fileType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp|svg)(\?|#|$)/i.test(att.url || att.name);
}

export const OtherExpenseDnttModal: React.FC<OtherExpenseDnttModalProps> = ({
  project,
  allProjects,
  expense,
  currentUser,
  users,
  companyLogoUrl,
  onClose,
  onSaveDntt,
  onPmConfirmDntt,
  onTh3CheckDocs,
  onDirectorReviewTh3Dntt,
  onFinalizeOtherExpense,
}) => {
  const isArchivedRecord =
    expense.recordState === 'DELETED' || expense.recordState === 'TRANSFERRED_OUT';
  const canEditDntt =
    !isArchivedRecord &&
    canAccountantProcessOtherExpense(currentUser) &&
    expense.workflowStatus !== 'COMPLETED' &&
    expense.workflowStatus !== 'REJECTED';
  const canDirectorApprove =
    !isArchivedRecord && canDirectorApproveReimbursementDntt(currentUser);
  const canPmConfirm =
    !isArchivedRecord && canPmConfirmOtherExpenseDntt(currentUser, project, expense);
  const isCompleted = expense.workflowStatus === 'COMPLETED';
  const isRejected = expense.workflowStatus === 'REJECTED';

  const initialDntt = useMemo(
    () =>
      buildDefaultDnttForExpense(
        project,
        expense,
        currentUser,
        users,
        expense.dntt ?? project.otherExpenseDntts?.[expense.id]
      ),
    [project, expense, currentUser, users]
  );

  const [draft, setDraft] = useState<OtherExpenseDnttData>(initialDntt);
  const [uncAttachments, setUncAttachments] = useState<OtherExpenseAttachment[]>(
    expense.uncAttachments ?? []
  );
  const [uploadingUnc, setUploadingUnc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [cleanedCorruptedDirectorNotice, setCleanedCorruptedDirectorNotice] = useState<
    string | null
  >(null);

  // TH3 Return Docs Reason / Director Reject Reason inline inputs
  const [showReturnReasonBox, setShowReturnReasonBox] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [showDirectorRejectBox, setShowDirectorRejectBox] = useState(false);
  const [directorRejectReason, setDirectorRejectReason] = useState('');

  // Tự động phát hiện & dọn sạch tên không phải SUPER_ADMIN bị ghi nhầm vào cột GIÁM ĐỐC DUYỆT
  const corruptedDirectorDetectedName = useMemo(() => {
    const expName = (expense.directorDnttApprovedByName || '').trim();
    const expId = (expense.directorDnttApprovedById || '').trim();
    if (
      (expName || expId) &&
      !isSuperAdminIdentity(expId || undefined, expName || undefined, users)
    ) {
      return expName || expId;
    }
    const rawDnttDir = (
      expense.dntt?.approvedByDirectorName ||
      project.otherExpenseDntts?.[expense.id]?.approvedByDirectorName ||
      ''
    ).trim();
    if (rawDnttDir && !isSuperAdminIdentity(undefined, rawDnttDir, users)) {
      return rawDnttDir;
    }
    return '';
  }, [
    expense.directorDnttApprovedById,
    expense.directorDnttApprovedByName,
    expense.dntt?.approvedByDirectorName,
    expense.id,
    project.otherExpenseDntts,
    users,
  ]);

  useEffect(() => {
    setDraft(initialDntt);
    setUncAttachments(expense.uncAttachments ?? []);
    setErrorMsg(null);
    if (corruptedDirectorDetectedName) {
      setCleanedCorruptedDirectorNotice(
        `Đã tự động xóa tên/chữ ký bị ghi nhầm (${corruptedDirectorDetectedName}) khỏi cột GIÁM ĐỐC DUYỆT và mở lại quyền Giám đốc Duyệt ĐNTT.`
      );
    } else {
      setCleanedCorruptedDirectorNotice(null);
    }
  }, [initialDntt, expense.uncAttachments, corruptedDirectorDetectedName]);

  useEffect(() => {
    document.body.classList.add('nikkoh-print-modal-open');
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
    };
  }, []);

  const isDirectorTrulyApproved = useMemo(
    () => hasValidDirectorDnttApproval(expense, users, draft),
    [draft, expense, users]
  );
  const isPmTrulyConfirmed = useMemo(
    () => hasValidPmDnttConfirmation(expense, users),
    [expense, users]
  );

  const recomputed = useMemo(() => recomputeDnttTotals(draft.items), [draft.items]);
  const amountInWords = useMemo(
    () => `${numberToVietnameseWords(recomputed.totalAmount)}.`,
    [recomputed.totalAmount]
  );
  const dateParts = splitIsoDate(draft.requestDate);
  const rawStatusBadge = getOtherExpenseStatusBadge(expense);
  const statusBadge =
    !isDirectorTrulyApproved &&
    !isCompleted &&
    !isRejected &&
    (expense.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
      expense.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
      expense.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY')
      ? { label: '⏳ Chờ PM / Giám đốc duyệt ĐNTT', tone: 'purple' as const }
      : rawStatusBadge;

  const receiptList: OtherExpenseAttachment[] = useMemo(() => {
    if (expense.receiptAttachments && expense.receiptAttachments.length > 0) {
      return expense.receiptAttachments;
    }
    if (expense.attachmentUrl) {
      return [
        {
          id: `legacy-att-${expense.id}`,
          name: expense.attachmentName || 'Chứng từ đính kèm',
          url: expense.attachmentUrl,
          uploadedAt: expense.date || new Date().toISOString().slice(0, 10),
          uploadedByName: expense.enteredBy || '',
        },
      ];
    }
    return [];
  }, [expense]);

  const findUserSigByNameOrId = (userId?: string, userName?: string): string | undefined => {
    if (userId) {
      const u = users.find((x) => x.id === userId);
      if (u?.signatureUrl) return u.signatureUrl;
    }
    const clean = (userName || '').trim().toLowerCase();
    if (!clean) return undefined;
    return users.find((x) => x.name.trim().toLowerCase() === clean)?.signatureUrl;
  };

  // 1. NGƯỜI ĐỀ NGHỊ
  const requesterSignerName = (expense.enteredBy || '').trim();
  const requesterSignerSigUrl = findUserSigByNameOrId(expense.enteredById, requesterSignerName);

  // 2. KẾ TOÁN LẬP PHIẾU (CHỈ Kế toán ACCOUNTANT — TUYỆT ĐỐI KHÔNG tự điền Giám đốc SUPER_ADMIN)
  const accountantSignerInfo = useMemo(() => {
    const candidates: Array<{ id?: string; name?: string }> = [
      { id: draft.createdById, name: draft.createdByName },
      { id: expense.accountantCompletedById, name: expense.accountantCompletedByName },
      { id: undefined, name: draft.paidByAccountantName },
      { id: undefined, name: expense.docCheckedByName },
    ];
    for (const c of candidates) {
      const cleanName = (c.name || '').trim();
      if (!cleanName) continue;
      if (isSuperAdminIdentity(c.id, cleanName, users)) continue;
      const matched =
        (c.id ? users.find((u) => u.id === c.id) : undefined) ||
        users.find((u) => u.name.trim().toLowerCase() === cleanName.toLowerCase());
      if (matched && matched.role !== 'ACCOUNTANT') continue;
      return {
        name: matched?.name || cleanName,
        sigUrl: matched?.signatureUrl,
      };
    }
    return { name: '', sigUrl: undefined };
  }, [
    draft.createdById,
    draft.createdByName,
    draft.paidByAccountantName,
    expense.accountantCompletedById,
    expense.accountantCompletedByName,
    expense.docCheckedByName,
    users,
  ]);

  // 3. GIÁM ĐỐC DỰ ÁN / PM (CHỈ hiển thị khi PM hoặc PROJECT_DIRECTOR thực sự đã bấm Xác nhận ĐNTT)
  const pmSignerInfo = useMemo(() => {
    if (!isPmTrulyConfirmed) {
      return { name: '', sigUrl: undefined };
    }
    const reviewedName = (expense.leaderReviewedByName || '').trim();
    const matched =
      (expense.leaderReviewedById
        ? users.find((u) => u.id === expense.leaderReviewedById)
        : undefined) ||
      users.find((u) => u.name.trim().toLowerCase() === reviewedName.toLowerCase());
    return {
      name: matched?.name || reviewedName,
      sigUrl: matched?.signatureUrl,
    };
  }, [
    isPmTrulyConfirmed,
    expense.leaderReviewedById,
    expense.leaderReviewedByName,
    users,
  ]);

  // 4. GIÁM ĐỐC DUYỆT (CHỈ hiển thị khi Giám đốc SUPER_ADMIN thực sự đã bấm Duyệt ĐNTT — TUYỆT ĐỐI để trống nếu chưa duyệt hoặc lưu nhầm tên Kế toán)
  const directorSignerInfo = useMemo(() => {
    if (!isDirectorTrulyApproved) {
      return { name: '', sigUrl: undefined };
    }
    const admin =
      (expense.directorDnttApprovedById
        ? users.find(
            (u) => u.id === expense.directorDnttApprovedById && u.role === 'SUPER_ADMIN'
          )
        : undefined) ||
      users.find(
        (u) =>
          u.role === 'SUPER_ADMIN' &&
          u.name.trim().toLowerCase() ===
            (expense.directorDnttApprovedByName || draft.approvedByDirectorName || '')
              .trim()
              .toLowerCase()
      ) ||
      users.find((u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE') ||
      users.find((u) => u.role === 'SUPER_ADMIN');
    return {
      name:
        (isSuperAdminIdentity(
          expense.directorDnttApprovedById,
          expense.directorDnttApprovedByName,
          users
        )
          ? expense.directorDnttApprovedByName
          : '') ||
        (isSuperAdminIdentity(undefined, draft.approvedByDirectorName, users)
          ? draft.approvedByDirectorName
          : '') ||
        admin?.name ||
        '',
      sigUrl: admin?.signatureUrl,
    };
  }, [
    isDirectorTrulyApproved,
    draft.approvedByDirectorName,
    expense.directorDnttApprovedById,
    expense.directorDnttApprovedByName,
    users,
  ]);

  // Lọc TUYỆT ĐỐI chỉ nhân sự nội bộ Nikkoh đang hoạt động (loại bỏ CĐT / Thiết kế CĐT / Tư vấn / Đối tác ngoài)
  const activeUsersForQuickSelect = useMemo(
    () => getInternalNikkohStaff(users),
    [users]
  );

  const updateLineItem = (
    idx: number,
    patch: Partial<OtherExpenseDnttLineItem>
  ) => {
    setDraft((prev) => {
      const nextItems = prev.items.map((item, i) =>
        i === idx ? { ...item, ...patch } : item
      );
      const totals = recomputeDnttTotals(nextItems);
      return {
        ...prev,
        items: totals.items,
        totalPreTax: totals.totalPreTax,
        totalTax: totals.totalTax,
        totalAmount: totals.totalAmount,
      };
    });
  };

  const addLineItem = () => {
    setDraft((prev) => {
      const nextItems: OtherExpenseDnttLineItem[] = [
        ...prev.items,
        {
          id: `dntt-li-${Date.now()}-${prev.items.length + 1}`,
          description: '',
          preTaxAmount: 0,
          taxAmount: 0,
          totalAmount: 0,
        },
      ];
      const totals = recomputeDnttTotals(nextItems);
      return {
        ...prev,
        items: totals.items,
        totalPreTax: totals.totalPreTax,
        totalTax: totals.totalTax,
        totalAmount: totals.totalAmount,
      };
    });
  };

  const removeLineItem = (idx: number) => {
    if (draft.items.length <= 1) return;
    setDraft((prev) => {
      const nextItems = prev.items.filter((_, i) => i !== idx);
      const totals = recomputeDnttTotals(nextItems);
      return {
        ...prev,
        items: totals.items,
        totalPreTax: totals.totalPreTax,
        totalTax: totals.totalTax,
        totalAmount: totals.totalAmount,
      };
    });
  };

  const handleUploadUncFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingUnc(true);
    setErrorMsg(null);
    const uploaded: OtherExpenseAttachment[] = [];
    for (const file of Array.from(files)) {
      const res = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!res.ok || !res.publicUrl) {
        setUploadingUnc(false);
        setErrorMsg(res.error || `Không thể tải lên tệp ${file.name}.`);
        return;
      }
      uploaded.push({
        id: `unc-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: res.fileName || file.name,
        url: res.publicUrl,
        fileType: file.type,
        uploadedAt: new Date().toISOString(),
        uploadedByName: currentUser.name,
      });
    }
    setUploadingUnc(false);
    setUncAttachments((prev) => [...prev, ...uploaded]);
    setSuccessMsg(`Đã tải lên ${uploaded.length} tệp UNC / Phiếu chi.`);
  };

  const buildPayloadDntt = (): OtherExpenseDnttData => ({
    ...draft,
    items: recomputed.items,
    totalPreTax: recomputed.totalPreTax,
    totalTax: recomputed.totalTax,
    totalAmount: recomputed.totalAmount,
  });

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const payload = buildPayloadDntt();
    const res = await onSaveDntt(project.id, expense.id, payload, uncAttachments);
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể lưu Phiếu ĐNTT.');
      return;
    }
    setSuccessMsg('Đã lưu Phiếu Đề Nghị Thanh Toán và đồng bộ lên Supabase.');
  };

  const handleSubmitTh3DnttToDirector = async () => {
    if (!onTh3CheckDocs) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const payload = buildPayloadDntt();
    const res = await onTh3CheckDocs(
      project.id,
      expense.id,
      'SUBMIT_DNTT_TO_DIRECTOR',
      {
        dntt: payload,
        uncAttachments,
      }
    );
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể trình ĐNTT hoàn ứng lên Giám đốc.');
      return;
    }
    setSuccessMsg('Chứng từ đạt — Đã lập Phiếu ĐNTT và trình Giám đốc phê duyệt hoàn ứng.');
  };

  const handleReturnTh3Docs = async () => {
    if (!onTh3CheckDocs) return;
    if (!returnReason.trim()) {
      setErrorMsg('Vui lòng nhập nội dung chứng từ cần bổ sung trước khi trả lại.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    const res = await onTh3CheckDocs(project.id, expense.id, 'NEED_MORE_DOCS', {
      reason: returnReason.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể gửi yêu cầu bổ sung chứng từ.');
      return;
    }
    setShowReturnReasonBox(false);
    setReturnReason('');
    setSuccessMsg('Đã trả lại đề xuất & thông báo tới người đề nghị bổ sung chứng từ.');
  };

  const handlePmConfirm = async () => {
    if (!onPmConfirmDntt) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await onPmConfirmDntt(project.id, expense.id);
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể xác nhận ĐNTT với vai trò PM / Giám đốc dự án.');
      return;
    }
    setSuccessMsg('PM / Giám đốc dự án đã ký xác nhận vào cột GIÁM ĐỐC DỰ ÁN / PM.');
  };

  const handleDirectorApproveTh3 = async () => {
    if (!onDirectorReviewTh3Dntt) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await onDirectorReviewTh3Dntt(project.id, expense.id, 'APPROVE');
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể phê duyệt Phiếu ĐNTT.');
      return;
    }
    setCleanedCorruptedDirectorNotice(null);
    setSuccessMsg('Đã duyệt ĐNTT — Chờ Kế toán chi tiền.');
  };

  const handleDirectorRejectTh3 = async () => {
    if (!onDirectorReviewTh3Dntt) return;
    if (!directorRejectReason.trim()) {
      setErrorMsg('Vui lòng nhập lý do từ chối Phiếu ĐNTT.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    const res = await onDirectorReviewTh3Dntt(
      project.id,
      expense.id,
      'REJECT',
      directorRejectReason.trim()
    );
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể từ chối Phiếu ĐNTT.');
      return;
    }
    setShowDirectorRejectBox(false);
    setDirectorRejectReason('');
    setSuccessMsg('Đã từ chối Phiếu ĐNTT.');
  };

  const canAccountantFinalize =
    canEditDntt &&
    isDirectorTrulyApproved &&
    Boolean(onFinalizeOtherExpense) &&
    (expense.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_DISBURSE' ||
      expense.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD' ||
      expense.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY');

  const finalizeButtonLabel =
    expense.workflowStatus === 'APPROVED_WAITING_ACCOUNTANT_RECORD'
      ? 'Xác nhận đã ghi nhận vào dự án'
      : expense.workflowStatus === 'APPROVED_WAITING_REIMBURSEMENT_PAY'
      ? 'Xác nhận đã chi hoàn ứng'
      : 'Xác nhận đã giải ngân';

  const handleFinalize = async () => {
    if (!onFinalizeOtherExpense) return;
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const payload = buildPayloadDntt();
    const res = await onFinalizeOtherExpense(project.id, expense.id, {
      dntt: payload,
      uncAttachments,
      voucherNo: payload.prepaidVoucherNumber,
      completedDate: new Date().toISOString().slice(0, 10),
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể xác nhận hoàn tất khoản chi.');
      return;
    }
    setSuccessMsg(
      'Đã hoàn tất xử lý, chốt chi phí vào dự án và gửi thông báo tới Giám đốc, PM và Người đề xuất.'
    );
  };

  const modalContent = (
    <div
      data-testid="other-expense-dntt-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Phiếu Đề Nghị Thanh Toán ${draft.requestNumber}`}
      className="fixed inset-0 z-[95] bg-slate-900/65 flex items-center justify-center p-3 sm:p-5 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible"
    >
      <style media="print">{`@page { size: A4 portrait; margin: 12mm 14mm; }`}</style>

      <div className="bg-white rounded-xl w-full max-w-[920px] max-h-[95vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet">
        {/* Top Action Bar (.no-print) */}
        <div className="no-print px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">
                Phiếu Đề Nghị Thanh Toán (ĐNTT) — Chi phí khác
              </span>
              <span
                data-testid="other-dntt-status-badge"
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  statusBadge.tone === 'emerald'
                    ? 'bg-emerald-700 text-white'
                    : statusBadge.tone === 'rose'
                    ? 'bg-rose-700 text-white'
                    : statusBadge.tone === 'purple'
                    ? 'bg-purple-700 text-white'
                    : statusBadge.tone === 'sky'
                    ? 'bg-sky-600 text-white'
                    : 'bg-amber-400 text-slate-950'
                }`}
              >
                {statusBadge.label}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5 truncate">
              {getOtherExpenseFlowLabel(draft.flowType)} · Số phiếu: {draft.requestNumber} · Khổ A4 Đứng
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEditDntt && (
              <button
                type="button"
                data-testid="other-dntt-save-btn"
                disabled={saving || uploadingUnc}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu Phiếu ĐNTT</span>
              </button>
            )}

            {canEditDntt &&
              expense.flowType === 'PERSONAL_REIMBURSEMENT' &&
              (expense.workflowStatus === 'PENDING_ACCOUNTANT_DOC_CHECK' ||
                expense.workflowStatus === 'NEED_MORE_DOCS') &&
              onTh3CheckDocs && (
                <>
                  <button
                    type="button"
                    data-testid="other-dntt-return-docs-btn"
                    disabled={saving}
                    onClick={() => setShowReturnReasonBox((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Yêu cầu bổ sung chứng từ</span>
                  </button>
                  <button
                    type="button"
                    data-testid="other-dntt-submit-director-btn"
                    disabled={saving || uploadingUnc}
                    onClick={() => void handleSubmitTh3DnttToDirector()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Chứng từ đạt — Trình GĐ duyệt ĐNTT</span>
                  </button>
                </>
              )}

            {canPmConfirm && !isPmTrulyConfirmed && onPmConfirmDntt && (
              <button
                type="button"
                data-testid="other-dntt-pm-confirm-btn"
                disabled={saving}
                onClick={() => void handlePmConfirm()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>✍️ PM Xác nhận ĐNTT</span>
              </button>
            )}

            {canDirectorApprove &&
              !isDirectorTrulyApproved &&
              !isRejected &&
              onDirectorReviewTh3Dntt && (
                <>
                  <button
                    type="button"
                    data-testid="other-dntt-director-approve-btn"
                    disabled={saving}
                    onClick={() => void handleDirectorApproveTh3()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>✅ Giám đốc Duyệt ĐNTT</span>
                  </button>
                  <button
                    type="button"
                    data-testid="other-dntt-director-reject-btn"
                    disabled={saving}
                    onClick={() => setShowDirectorRejectBox((v) => !v)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Từ chối</span>
                  </button>
                </>
              )}

            {canAccountantFinalize && (
              <button
                type="button"
                data-testid="other-dntt-finalize-btn"
                disabled={saving || uploadingUnc}
                onClick={() => void handleFinalize()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{finalizeButtonLabel}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="other-dntt-print-pdf-btn"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Xuất Phiếu ĐNTT (PDF)</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto flex-1 bg-slate-100/75 p-4 sm:p-6 space-y-4 print:p-0 print:bg-white print:overflow-visible">
          {cleanedCorruptedDirectorNotice && (
            <div className="no-print rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{cleanedCorruptedDirectorNotice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="no-print rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="no-print rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {draft.flowType === 'COMPANY_PREPAID' && (
            <div className="no-print rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                CHỈ GHI NHẬN HẠCH TOÁN — KHÔNG CHI TIỀN LẠI (Công ty đã xuất quỹ trước ngày{' '}
                {draft.prepaidDate ? formatDateVN(draft.prepaidDate) : '—'})
              </span>
            </div>
          )}

          {showReturnReasonBox && (
            <div className="no-print rounded-xl border border-rose-300 bg-rose-50 p-3.5 space-y-2 text-xs">
              <label className="block font-bold text-rose-900">
                Lý do yêu cầu người đề nghị bổ sung chứng từ *
              </label>
              <textarea
                rows={2}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="VD: Hóa đơn bị mờ MST, thiếu biên nhận thanh toán hoặc thiếu ảnh chụp hàng hóa thực tế..."
                className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowReturnReasonBox(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleReturnTh3Docs()}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                >
                  Gửi yêu cầu bổ sung
                </button>
              </div>
            </div>
          )}

          {showDirectorRejectBox && (
            <div className="no-print rounded-xl border border-rose-300 bg-rose-50 p-3.5 space-y-2 text-xs">
              <label className="block font-bold text-rose-900">
                Lý do Giám đốc từ chối Phiếu ĐNTT *
              </label>
              <textarea
                rows={2}
                value={directorRejectReason}
                onChange={(e) => setDirectorRejectReason(e.target.value)}
                placeholder="Nhập lý do từ chối..."
                className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDirectorRejectBox(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDirectorRejectTh3()}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                >
                  Xác nhận từ chối
                </button>
              </div>
            </div>
          )}

          {isCompleted && (
            <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Đã hoàn tất xử lý &amp; chốt vào Tổng chi thực tế dự án bởi{' '}
                <strong>{expense.accountantCompletedByName || draft.paidByAccountantName}</strong>{' '}
                {draft.paidByAccountantAt ? `(${formatDateVN(draft.paidByAccountantAt)})` : ''}.
              </span>
            </div>
          )}

          {isRejected && expense.rejectionReason && (
            <div className="no-print rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
              <strong>Đã bị từ chối:</strong> {expense.rejectionReason}
            </div>
          )}

          {/* Attachments Review & UNC Uploader (.no-print) */}
          <div className="no-print rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-amber-600" />
                <span>Chứng từ hóa đơn / Biên lai &amp; Ủy nhiệm chi (nikkoh_files)</span>
              </h4>
              {canEditDntt && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingUnc ? 'Đang tải UNC...' : 'Tải lên UNC / Phiếu chi'}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf"
                    onChange={(e) => void handleUploadUncFiles(e.target.files)}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <p className="font-semibold text-slate-700">
                  Hóa đơn / Biên lai của người đề nghị ({receiptList.length})
                </p>
                {receiptList.length === 0 ? (
                  <p className="text-slate-500">Không có tệp hóa đơn đính kèm.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {receiptList.map((att) => (
                      <a
                        key={att.id}
                        href={att.url}
                        target="_blank"
                        rel="noreferrer"
                        className="group rounded-lg border border-slate-200 bg-white p-2 hover:border-sky-400 flex flex-col gap-1.5"
                      >
                        {isImageAttachment(att) ? (
                          <img
                            src={att.url}
                            alt={att.name}
                            className="w-full h-24 object-cover rounded border border-slate-100"
                          />
                        ) : (
                          <div className="w-full h-24 rounded bg-slate-100 flex items-center justify-center text-slate-600">
                            <FileText className="w-7 h-7" />
                          </div>
                        )}
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 group-hover:underline truncate">
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </span>
                      </a>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <p className="font-semibold text-slate-700">
                  Ủy nhiệm chi (UNC) / Phiếu chi của Kế toán ({uncAttachments.length})
                </p>
                {uncAttachments.length === 0 ? (
                  <p className="text-slate-500">Chưa tải lên UNC / Phiếu chi.</p>
                ) : (
                  <div className="space-y-1.5">
                    {uncAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2"
                      >
                        <a
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-blue-700 hover:underline font-semibold truncate"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </a>
                        {canEditDntt && (
                          <button
                            type="button"
                            onClick={() =>
                              setUncAttachments((prev) => prev.filter((x) => x.id !== att.id))
                            }
                            className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                            title="Gỡ tệp UNC"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Accountant Editable Form (.no-print) */}
          {canEditDntt && (
            <div
              data-testid="other-dntt-editor-panel"
              className="no-print rounded-xl border border-amber-300 bg-white p-4 space-y-3.5 text-xs shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900">
                  Soạn thảo &amp; Hiệu chỉnh Thông tin Phiếu ĐNTT
                </h4>
                <span className="text-[11px] text-slate-500">
                  Các thay đổi sẽ cập nhật trực tiếp lên bản in A4 bên dưới
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số phiếu ĐNTT *
                  </label>
                  <input
                    type="text"
                    value={draft.requestNumber}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, requestNumber: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày lập phiếu *
                  </label>
                  <input
                    type="date"
                    value={draft.requestDate}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, requestDate: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Thuộc Dự án *
                  </label>
                  <select
                    value={draft.dnttProjectId}
                    onChange={(e) => {
                      const picked = allProjects.find((p) => p.id === e.target.value);
                      if (picked) {
                        setDraft((prev) => ({
                          ...prev,
                          dnttProjectId: picked.id,
                          dnttProjectCode: picked.code,
                          dnttProjectName: picked.name,
                        }));
                      }
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    {allProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Đối tượng nhận tiền (Chi cho ai) *
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.recipientName}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, recipientName: e.target.value }))
                      }
                      placeholder="Họ tên cá nhân hoặc tên đơn vị nhận tiền..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300"
                    />
                    <select
                      aria-label="Chọn nhanh từ nhân sự nội bộ Nikkoh"
                      value=""
                      onChange={(e) => {
                        const pickedId = e.target.value;
                        if (!pickedId) return;
                        const pickedUser = activeUsersForQuickSelect.find(
                          (u) => u.id === pickedId
                        );
                        if (pickedUser) {
                          setDraft((prev) => ({
                            ...prev,
                            recipientName: pickedUser.name,
                            bankAccountNumber: pickedUser.bankAccountNumber?.trim() || '',
                            bankName: pickedUser.bankName?.trim() || '',
                          }));
                        }
                      }}
                      className="w-44 px-2 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-[11px]"
                    >
                      <option value="">Chọn nhân sự nội bộ...</option>
                      {activeUsersForQuickSelect.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số tài khoản
                  </label>
                  <input
                    type="text"
                    value={draft.bankAccountNumber}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, bankAccountNumber: e.target.value }))
                    }
                    placeholder="Số TK ngân hàng..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngân hàng
                  </label>
                  <input
                    type="text"
                    value={draft.bankName}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, bankName: e.target.value }))
                    }
                    placeholder="VD: Techcombank / Vietcombank"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <p className="font-bold text-slate-800">Phân loại tính chất khoản chi</p>
                  {(
                    [
                      {
                        value: 'NEW_ADVANCE',
                        label: 'TH1 — Chi tạm ứng / Chi thanh toán mới',
                      },
                      {
                        value: 'COMPANY_PREPAID',
                        label: 'TH2 — Hợp thức hóa khoản Công ty đã chi trước (Không chi lại)',
                      },
                      {
                        value: 'PERSONAL_REIMBURSEMENT',
                        label: 'TH3 — Chi hoàn ứng cho cá nhân đã tự ứng trước',
                      },
                    ] as { value: OtherExpenseFlowType; label: string }[]
                  ).map((opt) => (
                    <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="other-dntt-flow"
                        checked={draft.flowType === opt.value}
                        onChange={() =>
                          setDraft((prev) => ({ ...prev, flowType: opt.value }))
                        }
                        className="h-3.5 w-3.5"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <p className="font-bold text-slate-800">Trạng thái thanh toán thực tế</p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="other-dntt-paid-actual"
                      checked={draft.paymentStatusActual === 'UNPAID'}
                      onChange={() =>
                        setDraft((prev) => ({ ...prev, paymentStatusActual: 'UNPAID' }))
                      }
                      className="h-3.5 w-3.5"
                    />
                    <span>Chưa chi (Đề nghị xuất quỹ)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="other-dntt-paid-actual"
                      checked={draft.paymentStatusActual === 'PREPAID'}
                      onChange={() =>
                        setDraft((prev) => ({ ...prev, paymentStatusActual: 'PREPAID' }))
                      }
                      className="h-3.5 w-3.5"
                    />
                    <span>Đã chi trước (Nhập ngày chi / Số chứng từ)</span>
                  </label>
                  {draft.paymentStatusActual === 'PREPAID' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <input
                        type="date"
                        value={draft.prepaidDate || ''}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, prepaidDate: e.target.value }))
                        }
                        className="px-2.5 py-1 rounded border border-slate-300 bg-white font-mono-tabular"
                      />
                      <input
                        type="text"
                        value={draft.prepaidVoucherNumber || ''}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            prepaidVoucherNumber: e.target.value,
                          }))
                        }
                        placeholder="Số PC / UNC..."
                        className="px-2.5 py-1 rounded border border-slate-300 bg-white font-mono-tabular"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Itemized Rows Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-800">Bảng kê nội dung chi tiết</p>
                  <button
                    type="button"
                    onClick={addLineItem}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Thêm dòng</span>
                  </button>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-2 py-2 text-center w-10">STT</th>
                        <th className="px-2 py-2 text-left">Nội dung chi phí</th>
                        <th className="px-2 py-2 text-right w-36">Trước thuế (VNĐ)</th>
                        <th className="px-2 py-2 text-right w-32">VAT / Thuế (VNĐ)</th>
                        <th className="px-2 py-2 text-right w-36">Tổng cộng (VNĐ)</th>
                        <th className="px-2 py-2 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {draft.items.map((item, idx) => (
                        <tr key={item.id}>
                          <td className="px-2 py-1.5 text-center font-mono-tabular">
                            {idx + 1}
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={item.description}
                              onChange={(e) =>
                                updateLineItem(idx, { description: e.target.value })
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <CurrencyInput
                              value={item.preTaxAmount}
                              onChangeValue={(v) => updateLineItem(idx, { preTaxAmount: v })}
                              className="w-full px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right font-semibold"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <CurrencyInput
                              value={item.taxAmount}
                              onChangeValue={(v) => updateLineItem(idx, { taxAmount: v })}
                              className="w-full px-2 py-1 rounded border border-slate-300 font-mono-tabular text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono-tabular font-bold text-slate-900">
                            {formatVND(item.preTaxAmount + item.taxAmount)}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            {draft.items.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeLineItem(idx)}
                                className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú trên phiếu ĐNTT
                  </label>
                  <input
                    type="text"
                    value={draft.note || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, note: e.target.value }))
                    }
                    placeholder="Ghi chú bổ sung (nếu có)..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
              </div>
            </div>
          )}

          {/* PRINTABLE A4 PORTRAIT SHEET (CHUẨN NIKKOH MST 0107745076) */}
          <div
            data-testid="other-expense-dntt-pdf-sheet"
            style={{ fontFamily: '"Times New Roman", Times, Georgia, serif' }}
            className="bg-white border border-slate-300 shadow-sm p-8 sm:p-10 text-slate-950 text-[13px] leading-relaxed print:border-none print:shadow-none print:p-0"
          >
            {/* Company Header */}
            <div className="flex items-start justify-between border-b border-slate-400 pb-3 mb-5 gap-4">
              <div className="flex items-center gap-3">
                <NikkohLogo variant="dark" size="xs" customLogoUrl={companyLogoUrl} />
                <div className="text-[11px] leading-snug font-sans">
                  <p className="font-extrabold text-slate-950 uppercase">
                    {COMPANY_LEGAL_NAME}
                  </p>
                  <p className="text-slate-700">
                    Mã số thuế: <strong className="font-mono-tabular">{COMPANY_TAX_ID}</strong>
                  </p>
                  <p className="text-slate-600">{COMPANY_ADDRESS}</p>
                </div>
              </div>
              <div className="text-right text-[11px] font-sans text-slate-700 shrink-0">
                <p className="font-mono-tabular font-bold text-slate-950">
                  Số phiếu: {draft.requestNumber}
                </p>
                <p className="font-mono-tabular">
                  Ngày lập: {formatDateVN(draft.requestDate)}
                </p>
                <p className="font-mono-tabular">Mã DA: {draft.dnttProjectCode}</p>
              </div>
            </div>

            {/* Title */}
            <div className="text-center mb-5">
              <h2 className="text-[19px] font-bold tracking-wide uppercase">
                PHIẾU ĐỀ NGHỊ THANH TOÁN
              </h2>
              <h3 className="text-[13px] font-bold uppercase tracking-wider text-slate-700">
                REQUEST FOR PAYMENT
              </h3>
            </div>

            {/* Meta Info Block */}
            <div className="space-y-1.5 mb-4 text-[13px]">
              <p>
                <strong>Thuộc Dự án / Công trình:</strong>{' '}
                <span className="font-bold">
                  {draft.dnttProjectCode} — {draft.dnttProjectName}
                </span>
              </p>
              <p>
                <strong>Đối tượng nhận tiền (Chi cho ai):</strong>{' '}
                <span className="font-bold uppercase">{draft.recipientName || '—'}</span>
              </p>
              <p>
                <strong>Thông tin tài khoản:</strong>{' '}
                <span className="font-mono-tabular font-semibold">
                  {draft.bankAccountNumber || '—'}
                </span>{' '}
                — Tại Ngân hàng: <strong>{draft.bankName || '—'}</strong>
              </p>
            </div>

            {/* 3 Flow Checkboxes + Actual Payment Status */}
            <div className="border border-slate-800 bg-slate-50/70 px-3.5 py-2.5 mb-4 text-[12px] space-y-1.5">
              <p className="font-bold uppercase text-[11.5px]">
                Tính chất khoản chi (Đánh dấu [☑] đúng luồng xử lý):
              </p>
              <div className="grid grid-cols-1 gap-1">
                <div>
                  <span className="font-mono-tabular font-bold mr-1.5">
                    {draft.flowType === 'NEW_ADVANCE' ? '[☑]' : '[☐]'}
                  </span>
                  <span>Chi tạm ứng / Chi thanh toán mới (TH1)</span>
                </div>
                <div>
                  <span className="font-mono-tabular font-bold mr-1.5">
                    {draft.flowType === 'COMPANY_PREPAID' ? '[☑]' : '[☐]'}
                  </span>
                  <span className="font-semibold">
                    Hợp thức hóa khoản Công ty đã chi trước — CHỈ GHI NHẬN HẠCH TOÁN, KHÔNG CHI TIỀN LẠI (TH2)
                  </span>
                </div>
                <div>
                  <span className="font-mono-tabular font-bold mr-1.5">
                    {draft.flowType === 'PERSONAL_REIMBURSEMENT' ? '[☑]' : '[☐]'}
                  </span>
                  <span>Chi hoàn ứng cho cá nhân đã tự ứng trước (TH3)</span>
                </div>
              </div>
              <div className="pt-1.5 border-t border-slate-300">
                <strong>Trạng thái thanh toán thực tế:</strong>{' '}
                {draft.paymentStatusActual === 'PREPAID' ? (
                  <span>
                    [☑] Đã chi trước (Ngày chi:{' '}
                    <strong>
                      {draft.prepaidDate ? formatDateVN(draft.prepaidDate) : '—'}
                    </strong>{' '}
                    · Số chứng từ:{' '}
                    <strong>{draft.prepaidVoucherNumber || '—'}</strong>)
                  </span>
                ) : (
                  <span>[☑] Chưa chi (Đề nghị xuất quỹ thanh toán)</span>
                )}
              </div>
            </div>

            {/* Detailed Cost Table */}
            <table className="w-full border-collapse border border-slate-800 text-[12.5px] mb-3">
              <thead>
                <tr className="bg-slate-100 font-bold text-center">
                  <th className="border border-slate-800 px-2 py-2 w-[7%]">STT</th>
                  <th className="border border-slate-800 px-2.5 py-2 text-left w-[45%]">
                    Nội dung chi phí
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right w-[16%]">
                    Trước thuế (VNĐ)
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right w-[14%]">
                    VAT / Thuế (VNĐ)
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right w-[18%]">
                    Tổng cộng (VNĐ)
                  </th>
                </tr>
              </thead>
              <tbody>
                {recomputed.items.map((item, idx) => (
                  <tr key={item.id}>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2">
                      {item.description || '—'}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular">
                      {formatNumberPlain(item.preTaxAmount)}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular">
                      {formatNumberPlain(item.taxAmount)}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      {formatNumberPlain(item.totalAmount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-200 font-bold">
                  <td className="border border-slate-800 px-2.5 py-2.5 text-center" colSpan={2}>
                    TỔNG CỘNG ĐỀ NGHỊ THANH TOÁN
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular">
                    {formatNumberPlain(recomputed.totalPreTax)}
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular">
                    {formatNumberPlain(recomputed.totalTax)}
                  </td>
                  <td
                    data-testid="other-dntt-total-cell"
                    className="border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular text-[14px]"
                  >
                    {formatNumberPlain(recomputed.totalAmount)}
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Amount in Words + Evidence Summary */}
            <div className="space-y-1.5 mb-5 text-[13px]">
              <p>
                <strong>Số tiền bằng chữ:</strong>{' '}
                <em data-testid="other-dntt-amount-words" className="font-bold">
                  {amountInWords}
                </em>
              </p>
              {draft.note && (
                <p className="text-[12px]">
                  <strong>Ghi chú:</strong> {draft.note}
                </p>
              )}
              <p className="text-[12px] text-slate-700">
                <strong>Chứng từ đính kèm:</strong> {receiptList.length} hóa đơn / biên lai
                {uncAttachments.length > 0
                  ? ` · ${uncAttachments.length} UNC / Phiếu chi đính kèm`
                  : ''}
                {draft.prepaidVoucherNumber
                  ? ` · Số chứng từ: ${draft.prepaidVoucherNumber}`
                  : ''}
                .
              </p>
            </div>

            {/* Date Line */}
            <div className="text-right italic mb-4 text-[12.5px]">
              Hà Nội, ngày {dateParts.dd} tháng {dateParts.mm} năm {dateParts.yyyy}
            </div>

            {/* 4-Column Signature Block (Khóa cứng đúng vai trò — Không bao giờ trộn Giám đốc sang cột khác) */}
            <div className="grid grid-cols-4 gap-3 text-center pt-1 print-avoid-break">
              <div>
                <p className="font-bold uppercase text-[11.5px]">NGƯỜI ĐỀ NGHỊ</p>
                <p className="italic text-[11px] text-slate-600">(Ký, ghi rõ họ tên)</p>
                <div className="h-20 flex items-center justify-center my-1">
                  {requesterSignerSigUrl && (
                    <img
                      src={requesterSignerSigUrl}
                      alt={`Chữ ký ${requesterSignerName}`}
                      className="max-h-[68px] max-w-[130px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold text-[12px]">
                  {requesterSignerName || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ người đề nghị
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="font-bold uppercase text-[11.5px]">KẾ TOÁN LẬP PHIẾU</p>
                <p className="italic text-[11px] text-slate-600">(Ký, ghi rõ họ tên)</p>
                <div className="h-20 flex items-center justify-center my-1">
                  {accountantSignerInfo.sigUrl && (
                    <img
                      src={accountantSignerInfo.sigUrl}
                      alt={`Chữ ký ${accountantSignerInfo.name}`}
                      className="max-h-[68px] max-w-[130px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold text-[12px]">
                  {accountantSignerInfo.name || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ Kế toán xác nhận
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="font-bold uppercase text-[11.5px]">GIÁM ĐỐC DỰ ÁN / PM</p>
                <p className="italic text-[11px] text-slate-600">(Ký xác nhận)</p>
                <div className="h-20 flex items-center justify-center my-1">
                  {pmSignerInfo.sigUrl && (
                    <img
                      src={pmSignerInfo.sigUrl}
                      alt={`Chữ ký ${pmSignerInfo.name}`}
                      className="max-h-[68px] max-w-[130px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-semibold text-[12px]">
                  {pmSignerInfo.name || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ PM xác nhận
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="font-bold uppercase text-[11.5px]">GIÁM ĐỐC DUYỆT</p>
                <p className="italic text-[11px] text-slate-600">(Ký duyệt, đóng dấu)</p>
                <div className="h-20 flex items-center justify-center my-1">
                  {directorSignerInfo.sigUrl && (
                    <img
                      src={directorSignerInfo.sigUrl}
                      alt={`Chữ ký ${directorSignerInfo.name}`}
                      className="max-h-[68px] max-w-[130px] object-contain select-none"
                      style={{ mixBlendMode: 'multiply' }}
                    />
                  )}
                </div>
                <p className="font-bold text-[12px]">
                  {directorSignerInfo.name || (
                    <span className="italic font-normal text-slate-400 print:hidden">
                      Chờ Giám đốc duyệt
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
