import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ExternalLink,
  FileWarning,
  Landmark,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ExpenseItem, Kt02Category, Project, UserAccount } from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { CurrencyInput } from '../../components/CurrencyInput';
import {
  normalizeReferenceCode,
  parseBankReceiptImage,
  type ParsedBankReceipt,
  verifyAmountMatchesWords,
} from './receiptOcrParser';
import { computeKt02RowMetrics } from '../../utils/kt02';
import {
  deleteBankReceiptLedgerRecord,
  detectMissingDocsForPayment,
  fetchAllSystemBankReceiptRefs,
  formatDuplicateReferenceMessage,
  formatMissingDocsBadge,
  loadProjectBankReceiptLedger,
  persistConfirmedBankReceipts,
  reconcileReceiptsAgainstProject,
  type BankReceiptLedgerRecord,
  type ReconcileActionMode,
  type ReconciledReceiptRow,
} from './receiptReconciler';

interface ProjectBankReceiptDropzoneProps {
  project: Project;
  allProjects: Project[];
  currentUser: UserAccount;
  onAddExpense?: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AddInstallment?: (
    projectId: string,
    entryId: string,
    payload: { label?: string; amount: number; date: string; note?: string }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onKt02AccountantUpsert?: (
    projectId: string,
    payload: {
      id?: string;
      category: Kt02Category;
      vendorName: string;
      workScope: string;
      preTaxAmount: number;
      vatPercent: number;
      tncnPercent: number;
      variationAmount: number;
      hasWarrantyRetention: boolean;
      warrantyPercent: number;
      note?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onJumpToPurchaseOrdersTab?: () => void;
}

export const ProjectBankReceiptDropzone: React.FC<ProjectBankReceiptDropzoneProps> = ({
  project,
  allProjects,
  currentUser,
  onAddExpense,
  onKt02AddInstallment,
  onKt02AccountantUpsert,
  onJumpToPurchaseOrdersTab,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [rows, setRows] = useState<ReconciledReceiptRow[]>([]);
  const [committing, setCommitting] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [ledger, setLedger] = useState<BankReceiptLedgerRecord[]>([]);

  useEffect(() => {
    let active = true;
    void loadProjectBankReceiptLedger(project.id).then((list) => {
      if (active) setLedger(list);
    });
    return () => {
      active = false;
    };
  }, [project.id]);

  const missingDocRecords = ledger.filter((rec) => (rec.missingDocs ?? []).length > 0);
  const activeKt02List = (project.kt02Entries ?? []).filter(
    (k) => k.recordState !== 'DELETED' && k.recordState !== 'TRANSFERRED_OUT'
  );
  const activeExpenseList = (project.expenses ?? []).filter(
    (e) => e.recordState !== 'DELETED' && e.recordState !== 'TRANSFERRED_OUT'
  );

  const handleFiles = async (files: File[]) => {
    const valid = files.filter(
      (f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.(jpe?g|png|webp|pdf)$/i.test(f.name)
    );
    if (valid.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Vui lòng chọn ảnh chụp biên lai (.jpg, .png, .webp) hoặc file .pdf.',
      });
      return;
    }

    setFeedback(null);
    setScanning(true);
    try {
      const systemRefs = await fetchAllSystemBankReceiptRefs(
        allProjects.length > 0 ? allProjects : [project]
      );
      const parsed: Array<{ receipt: ParsedBankReceipt; file: File }> = [];
      for (let i = 0; i < valid.length; i++) {
        const f = valid[i];
        setScanStatusText(`AI đang đọc biên lai ${i + 1}/${valid.length}: ${f.name}...`);
        const r = await parseBankReceiptImage(f, (p) => {
          setScanStatusText(`(${i + 1}/${valid.length}) ${p.message}`);
        });
        parsed.push({ receipt: r, file: f });
      }
      const pendingPreviewRefs = new Set(
        rows
          .map((x) => normalizeReferenceCode(x.receipt.referenceCode))
          .filter(Boolean)
      );
      const reconciled = reconcileReceiptsAgainstProject({
        receipts: parsed,
        project,
        allProjects: allProjects.length > 0 ? allProjects : [project],
        systemRefs,
        pendingPreviewRefs,
      });
      setRows((prev) => [...prev, ...reconciled]);
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  };

  const updateRow = (
    localId: string,
    updater: (row: ReconciledReceiptRow) => ReconciledReceiptRow
  ) => {
    setRows((prev) => prev.map((r) => (r.receipt.localId === localId ? updater(r) : r)));
  };

  const selectedValidCount = rows.filter(
    (r) => r.selected && !r.isDuplicateReference && r.reconcileAction !== 'SKIP' && r.receipt.amountDigits > 0
  ).length;

  const handleConfirmImport = async () => {
    if (selectedValidCount === 0 || committing) return;
    setCommitting(true);
    setFeedback(null);
    try {
      const res = await persistConfirmedBankReceipts({
        rows,
        project,
        currentUser,
        onAddExpense,
        onKt02AddInstallment,
        onKt02AccountantUpsert,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể cập nhật biên lai.' });
        return;
      }
      const nextLedger = await loadProjectBankReceiptLedger(project.id);
      setLedger(nextLedger);
      setRows([]);
      setFeedback({
        type: 'ok',
        text: `Đã cập nhật ${res.appliedCount} biên lai ngân hàng vào Bảng Chi Phí.${
          res.missingDocsAlertCount > 0
            ? ` Phát hiện ${res.missingDocsAlertCount} khoản chi thiếu PO / HĐ / ĐNTT — đã gắn cảnh báo đỏ và gửi thông báo tới Purchasing & Kế toán.`
            : ''
        }`,
      });
    } finally {
      setCommitting(false);
    }
  };

  const handleDeleteLedgerRecord = async (rec: BankReceiptLedgerRecord, recKey: string) => {
    if (deletingKey) return;
    setDeletingKey(recKey);
    setConfirmDeleteKey(null);
    setFeedback(null);
    try {
      const res = await deleteBankReceiptLedgerRecord({ project, record: rec });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Không thể xóa bản nạp nháp cũ.' });
        return;
      }
      setLedger(res.nextLedger);
      const releasedNorm = normalizeReferenceCode(rec.referenceCode);
      if (releasedNorm) {
        setRows((prev) =>
          prev.map((row) =>
            normalizeReferenceCode(row.receipt.referenceCode) === releasedNorm &&
            row.isDuplicateReference
              ? {
                  ...row,
                  isDuplicateReference: false,
                  duplicateLocationLabel: undefined,
                  duplicateDate: undefined,
                  duplicateMessage: undefined,
                  selected: row.reconcileAction !== 'SKIP',
                }
              : row
          )
        );
      }
      setFeedback({
        type: 'ok',
        text: `Đã xóa bản nạp nháp cũ (${rec.referenceCode} · ${formatVND(rec.amount)}) và giải phóng mã FT trên Supabase. Bạn có thể kéo thả lại ảnh biên lai để nạp chuẩn từ đầu.`,
      });
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div
      data-testid="bank-receipt-import-panel"
      className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 py-3 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Landmark className="w-4 h-4 text-amber-300 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold truncate">
              Đọc &amp; Đối Soát Biên Lai Chuyển Khoản Ngân Hàng (AI)
            </h3>
            <p className="text-[11px] text-slate-300">
              Techcombank Business, Vietcombank, MB, BIDV, ACB... · Không thay đổi số liệu cũ cho tới khi bấm xác nhận
            </p>
          </div>
        </div>
        {missingDocRecords.length > 0 && (
          <button
            type="button"
            onClick={() => onJumpToPurchaseOrdersTab?.()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold animate-pulse cursor-pointer shrink-0"
          >
            <FileWarning className="w-3.5 h-3.5" />
            <span>{missingDocRecords.length} khoản đã chi thiếu PO/HĐ/ĐNTT</span>
          </button>
        )}
      </div>

      <div className="p-4 space-y-3">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void handleFiles(Array.from(e.dataTransfer.files ?? []));
          }}
          onClick={() => !scanning && inputRef.current?.click()}
          className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400 hover:bg-indigo-50/30'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,.pdf"
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              e.target.value = '';
              void handleFiles(list);
            }}
          />
          {scanning ? (
            <div className="flex flex-col items-center gap-1.5 text-indigo-700 text-xs font-semibold py-1">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>{scanStatusText || 'AI đang đọc & kiểm tra chéo số tiền...'}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-700">
              <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="font-bold">Kéo thả cùng lúc nhiều ảnh biên lai chuyển khoản</span>
              <span className="text-slate-500">hoặc bấm chọn ảnh (.jpg, .png, .webp, .pdf)</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                <Sparkles className="w-3 h-3" /> Tự kiểm tra chéo số / chữ &amp; chống trùng mã FT
              </span>
            </div>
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

        {/* Saved Missing-Doc Alerts Strip (Khung vàng — kèm nút Xóa để nạp lại) */}
        {missingDocRecords.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50/80 p-3 space-y-2 text-xs">
            <div className="font-bold text-amber-950 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                ⚠️ Các khoản đã đối soát biên lai NH nhưng đang thiếu chứng từ PO/HĐ/ĐNTT ({missingDocRecords.length}):
              </span>
            </div>
            <div className="space-y-1.5">
              {missingDocRecords.map((rec) => {
                const recKey = `${rec.referenceCode}-${rec.confirmedAt}`;
                const isDeleting = deletingKey === recKey;
                const isConfirming = confirmDeleteKey === recKey;
                return (
                  <div
                    key={recKey}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                        {formatMissingDocsBadge(rec.missingDocs)}
                      </span>
                      <span className="font-semibold text-slate-900 truncate">
                        {rec.recipientName || 'Chưa rõ NCC'}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-600">
                        ({rec.referenceCode} · {formatDateVN(rec.transactionDate)})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="font-mono-tabular font-bold text-rose-800">
                        {formatVND(rec.amount)}
                      </span>
                      {rec.receiptUrl && (
                        <a
                          href={rec.receiptUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] text-blue-700 hover:underline font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" /> Biên lai
                        </a>
                      )}
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleDeleteLedgerRecord(rec, recKey)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                            <span>Xác nhận xóa</span>
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteKey(null)}
                            className="px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[10.5px] font-semibold cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(deletingKey)}
                          onClick={() => setConfirmDeleteKey(recKey)}
                          title="Xóa bản nạp nháp cũ khỏi chi phí / KT-02 và giải phóng mã FT để nạp lại"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" />
                          <span>🗑️ Xóa để nạp lại</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Reconciliation Preview Table */}
        {rows.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-900">
                Bảng Đối Soát Biên Lai ({rows.length} ảnh · {selectedValidCount} sẵn sàng cập nhật)
              </span>
              <button
                type="button"
                onClick={() => setRows([])}
                className="text-slate-500 hover:text-rose-600 font-semibold cursor-pointer"
              >
                Xóa tất cả bản nháp
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs border-collapse min-w-[920px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 text-left text-slate-700">
                    <th className="p-2.5 w-10 text-center">Chọn</th>
                    <th className="p-2.5 w-[210px]">Biên lai / Mã FT · Ngày</th>
                    <th className="p-2.5 w-[210px]">Số tiền (Ưu tiên biên lai NH)</th>
                    <th className="p-2.5 w-[210px]">Đơn vị nhận / Diễn giải</th>
                    <th className="p-2.5">Đối soát &amp; Hành động</th>
                    <th className="p-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((row) => {
                    const r = row.receipt;
                    const lockedDuplicate = row.isDuplicateReference;
                    return (
                      <tr
                        key={r.localId}
                        className={
                          lockedDuplicate
                            ? 'bg-rose-50/60'
                            : !r.isAmountVerified
                            ? 'bg-amber-50/50'
                            : 'bg-white'
                        }
                      >
                        <td className="p-2.5 text-center align-top">
                          <input
                            type="checkbox"
                            disabled={lockedDuplicate || row.reconcileAction === 'SKIP'}
                            checked={row.selected && !lockedDuplicate && row.reconcileAction !== 'SKIP'}
                            onChange={(e) =>
                              updateRow(r.localId, (cur) => ({ ...cur, selected: e.target.checked }))
                            }
                            className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="p-2.5 align-top space-y-1">
                          <div className="flex items-start gap-2">
                            {r.previewUrl && row.file.type.startsWith('image/') && (
                              <a href={r.previewUrl} target="_blank" rel="noreferrer" className="shrink-0">
                                <img
                                  src={r.previewUrl}
                                  alt={r.fileName}
                                  className="w-10 h-10 object-cover rounded border border-slate-200"
                                />
                              </a>
                            )}
                            <div className="min-w-0">
                              <div className="font-mono-tabular font-bold text-slate-900 truncate">
                                {r.referenceCode || '(Không rõ mã FT)'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {r.bankName || 'Ngân hàng'} · {formatDateVN(r.transactionDate)}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                                {r.fileName}
                              </div>
                            </div>
                          </div>
                          {lockedDuplicate && (
                            <div className="flex items-start gap-1 px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-bold leading-snug">
                              <Ban className="w-3 h-3 shrink-0 mt-0.5" />
                              <span>
                                {row.duplicateMessage ||
                                  formatDuplicateReferenceMessage(r.referenceCode, row.duplicateDate)}
                              </span>
                            </div>
                          )}
                          {row.duplicateLocationLabel && (
                            <div className="text-[10px] text-rose-700 font-semibold">
                              Tại: {row.duplicateLocationLabel}
                            </div>
                          )}
                        </td>

                        <td className="p-2.5 align-top space-y-1">
                          <CurrencyInput
                            disabled={lockedDuplicate}
                            value={r.amountDigits}
                            onChangeValue={(val) => {
                              const nextAmt = Math.max(0, Math.round(val));
                              const v = verifyAmountMatchesWords(nextAmt, r.amountInWords);
                              updateRow(r.localId, (cur) => {
                                let nextOverride: string | undefined;
                                if (cur.reconcileAction === 'LINK_EXISTING_KT02' && cur.matchedKt02) {
                                  const m = computeKt02RowMetrics(cur.matchedKt02, cur.matchedPo);
                                  const contractTotal = Math.max(
                                    0,
                                    Math.round(m.effectiveBaseline || m.contractValueAfterTax)
                                  );
                                  const paidSoFar = Math.max(0, Math.round(m.paidTotal));
                                  if (nextAmt > 0 && contractTotal > 0) {
                                    const nextPaid = paidSoFar + nextAmt;
                                    const nextRem = Math.max(0, contractTotal - nextPaid);
                                    nextOverride =
                                      paidSoFar === 0 && nextRem === 0
                                        ? `✅ Khớp 100% — Sau xác nhận: ${nextPaid.toLocaleString('vi-VN')} đ / ${contractTotal.toLocaleString('vi-VN')} đ · Còn lại: 0 đ`
                                        : nextPaid > contractTotal
                                        ? `⚠️ Vượt tổng HĐ: Đã chi ${paidSoFar.toLocaleString('vi-VN')} đ + Biên lai ${nextAmt.toLocaleString('vi-VN')} đ > ${contractTotal.toLocaleString('vi-VN')} đ`
                                        : `⚡ Cập nhật thanh toán KT-02: ${paidSoFar.toLocaleString('vi-VN')} đ → ${nextPaid.toLocaleString('vi-VN')} đ · Còn lại: ${nextRem.toLocaleString('vi-VN')} đ`;
                                  }
                                } else if (cur.oldAmount && cur.oldAmount !== nextAmt) {
                                  nextOverride = `⚡ Cập nhật theo biên lai NH: ${cur.oldAmount.toLocaleString('vi-VN')} đ → ${nextAmt.toLocaleString('vi-VN')} đ`;
                                }
                                return {
                                  ...cur,
                                  receipt: {
                                    ...cur.receipt,
                                    amountDigits: nextAmt,
                                    isAmountVerified: v.isVerified,
                                    amountVerificationNote: v.note,
                                  },
                                  amountOverrideText: nextOverride,
                                };
                              });
                            }}
                            className={`w-full px-2 py-1 rounded border font-mono-tabular font-bold ${
                              !r.isAmountVerified
                                ? 'border-rose-400 bg-rose-50 text-rose-900'
                                : 'border-slate-300 bg-white text-slate-900'
                            }`}
                          />
                          <div className="text-[10.5px] italic text-slate-600 line-clamp-2">
                            {r.amountInWords || '(Không đọc được chữ)'}
                          </div>
                          {r.isAmountVerified ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" /> Khớp số &amp; chữ 100%
                            </span>
                          ) : (
                            <span className="inline-block text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded px-1.5 py-0.5">
                              {r.amountVerificationNote || 'Vui lòng kiểm tra lại số tiền!'}
                            </span>
                          )}
                          {row.amountOverrideText && (
                            <div
                              className={`text-[10.5px] font-extrabold rounded px-1.5 py-0.5 border ${
                                row.amountOverrideText.startsWith('✅')
                                  ? 'text-emerald-900 bg-emerald-50 border-emerald-300'
                                  : row.amountOverrideText.startsWith('⚠️')
                                  ? 'text-rose-900 bg-rose-50 border-rose-300'
                                  : 'text-amber-900 bg-amber-100 border-amber-300'
                              }`}
                            >
                              {row.amountOverrideText}
                            </div>
                          )}
                        </td>

                        <td className="p-2.5 align-top space-y-1">
                          <div className="font-bold text-slate-900">
                            {r.recipientName || '(Chưa rõ người nhận)'}
                          </div>
                          {r.recipientAccount && (
                            <div className="font-mono-tabular text-[11px] text-slate-600">
                              STK: {r.recipientAccount}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-600 line-clamp-2">
                            {r.description || '(Không có diễn giải)'}
                          </div>
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              r.receiptCategory === 'INTERNAL_CASH_WITHDRAWAL'
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : r.receiptCategory === 'BANK_LOAN_INTEREST'
                                ? 'bg-violet-100 text-violet-900 border border-violet-300'
                                : 'bg-blue-100 text-blue-900 border border-blue-200'
                            }`}
                          >
                            {r.categoryLabel}
                          </span>
                        </td>

                        <td className="p-2.5 align-top space-y-1.5">
                          {r.receiptCategory === 'INTERNAL_CASH_WITHDRAWAL' && (
                            <div className="text-[10.5px] font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded px-2 py-1">
                              ⚠️ Rút tiền mặt về quỹ nội bộ — Mặc định BỎ QUA để tránh cộng đúp vào chi phí dự án (đã tính ở tạm ứng/hoàn ứng).
                            </div>
                          )}
                          {row.wrongProjectWarning && (
                            <div className="text-[10.5px] font-bold text-amber-950 bg-amber-100 border border-amber-400 rounded px-2 py-1">
                              {row.wrongProjectWarning}
                            </div>
                          )}
                          <select
                            disabled={lockedDuplicate}
                            value={row.reconcileAction}
                            onChange={(e) => {
                              const mode = e.target.value as ReconcileActionMode;
                              updateRow(r.localId, (cur) => ({
                                ...cur,
                                reconcileAction: mode,
                                selected: mode !== 'SKIP' && !cur.isDuplicateReference,
                              }));
                            }}
                            className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white text-[11px] font-semibold"
                          >
                            <option value="SKIP">Bỏ qua (Không hạch toán)</option>
                            {activeKt02List.length > 0 && (
                              <option value="LINK_EXISTING_KT02">
                                🔗 Xác nhận &amp; Gắn biên lai vào dòng KT-02 có sẵn
                              </option>
                            )}
                            {activeExpenseList.length > 0 && (
                              <option value="LINK_EXISTING_EXPENSE">
                                🔗 Xác nhận &amp; Gắn biên lai vào Chi phí ngoài có sẵn
                              </option>
                            )}
                            <option value="CREATE_NEW_KT02">
                              + Tạo dòng thanh toán KT-02 mới
                            </option>
                            <option value="CREATE_NEW_EXPENSE">
                              + Ghi nhận Chi phí mới {r.receiptCategory === 'BANK_LOAN_INTEREST' ? '(Lãi vay)' : ''}
                            </option>
                          </select>

                          {row.matchedKt02 && row.reconcileAction === 'LINK_EXISTING_KT02' && (
                            <div className="text-[10.5px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                              🎯 {row.matchReasonText || 'Đã tự khớp dòng KT-02'}:{' '}
                              <span className="text-slate-900">
                                {row.matchedKt02Index ? `#${row.matchedKt02Index} ` : ''}
                                {row.matchedKt02.vendorName}
                              </span>
                            </div>
                          )}

                          {row.reconcileAction === 'LINK_EXISTING_KT02' && activeKt02List.length > 0 && (
                            <select
                              value={row.targetKt02Id || ''}
                              onChange={(e) => {
                                const nextId = e.target.value;
                                const nextIdx = activeKt02List.findIndex((k) => k.id === nextId);
                                const nextKt = nextIdx >= 0 ? activeKt02List[nextIdx] : undefined;
                                const nextPo = nextKt?.purchaseOrderId
                                  ? (project.purchaseOrders ?? []).find(
                                      (p) => p.id === nextKt.purchaseOrderId && p.status !== 'CANCELLED'
                                    )
                                  : undefined;
                                const m = nextKt ? computeKt02RowMetrics(nextKt, nextPo) : null;
                                const contractTotal = m
                                  ? Math.max(0, Math.round(m.effectiveBaseline || m.contractValueAfterTax))
                                  : 0;
                                const paidSoFar = m ? Math.max(0, Math.round(m.paidTotal)) : 0;
                                const nextPaid = paidSoFar + r.amountDigits;
                                const nextRem = Math.max(0, contractTotal - nextPaid);
                                const nextOverride =
                                  nextKt && r.amountDigits > 0 && contractTotal > 0
                                    ? paidSoFar === 0 && nextRem === 0
                                      ? `✅ Khớp 100% — Sau xác nhận: ${nextPaid.toLocaleString('vi-VN')} đ / ${contractTotal.toLocaleString('vi-VN')} đ · Còn lại: 0 đ`
                                      : nextPaid > contractTotal
                                      ? `⚠️ Vượt tổng HĐ: Đã chi ${paidSoFar.toLocaleString('vi-VN')} đ + Biên lai ${r.amountDigits.toLocaleString('vi-VN')} đ > ${contractTotal.toLocaleString('vi-VN')} đ`
                                      : `⚡ Cập nhật thanh toán KT-02: ${paidSoFar.toLocaleString('vi-VN')} đ → ${nextPaid.toLocaleString('vi-VN')} đ · Còn lại: ${nextRem.toLocaleString('vi-VN')} đ`
                                    : undefined;

                                updateRow(r.localId, (cur) => ({
                                  ...cur,
                                  targetKt02Id: nextId,
                                  targetPoId: nextPo?.id,
                                  matchedKt02: nextKt,
                                  matchedKt02Index: nextIdx >= 0 ? nextIdx + 1 : undefined,
                                  matchedPo: nextPo,
                                  matchReasonText: 'Đã chọn dòng KT-02',
                                  oldAmount: paidSoFar > 0 ? paidSoFar : contractTotal,
                                  amountOverrideText: nextOverride,
                                  missingDocs: detectMissingDocsForPayment(
                                    project,
                                    nextPo,
                                    cur.receipt.receiptCategory
                                  ),
                                }));
                              }}
                              className="w-full px-2 py-1 rounded border border-blue-300 bg-blue-50/50 text-[11px] font-semibold"
                            >
                              {activeKt02List.map((kt, idx) => {
                                const lp = kt.purchaseOrderId
                                  ? (project.purchaseOrders ?? []).find(
                                      (p) => p.id === kt.purchaseOrderId && p.status !== 'CANCELLED'
                                    )
                                  : undefined;
                                const km = computeKt02RowMetrics(kt, lp);
                                const total = Math.max(
                                  0,
                                  Math.round(km.effectiveBaseline || km.contractValueAfterTax)
                                );
                                return (
                                  <option key={kt.id} value={kt.id}>
                                    #{idx + 1} {kt.vendorName} — {formatVND(total)}
                                  </option>
                                );
                              })}
                            </select>
                          )}

                          {row.reconcileAction === 'LINK_EXISTING_EXPENSE' && activeExpenseList.length > 0 && (
                            <select
                              value={row.targetExpenseId || ''}
                              onChange={(e) =>
                                updateRow(r.localId, (cur) => ({
                                  ...cur,
                                  targetExpenseId: e.target.value,
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-blue-300 bg-blue-50/50 text-[11px]"
                            >
                              {activeExpenseList.map((ex) => (
                                <option key={ex.id} value={ex.id}>
                                  {ex.description} ({formatVND(ex.preTaxAmount)})
                                </option>
                              ))}
                            </select>
                          )}

                          {row.missingDocs.length > 0 && row.reconcileAction !== 'SKIP' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[10px] font-bold">
                              {formatMissingDocsBadge(row.missingDocs)}
                            </span>
                          )}
                        </td>

                        <td className="p-2.5 text-center align-top">
                          <button
                            type="button"
                            onClick={() => setRows((prev) => prev.filter((x) => x.receipt.localId !== r.localId))}
                            title="Xóa dòng này"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[11px] text-slate-500">
                Kiểm tra kỹ các cảnh báo đỏ/vàng trước khi bấm xác nhận. Dữ liệu dự án chưa hề thay đổi cho tới khi bạn xác nhận.
              </p>
              <button
                type="button"
                data-testid="confirm-bank-receipt-import-btn"
                disabled={committing || selectedValidCount === 0}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm cursor-pointer"
              >
                {committing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tải ảnh &amp; lưu Supabase...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>✅ Xác nhận cập nhật vào Bảng Chi Phí ({selectedValidCount})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
