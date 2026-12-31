import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Landmark,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type {
  ClientPaymentStageKey,
  ExpenseItem,
  Project,
  UserAccount,
} from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import { getClientPaymentStageLabel } from '../../utils/clientPayments';
import {
  CASSO_DEFAULT_LOOKBACK_DAYS,
  defaultCassoLookbackRange,
} from '../../utils/cassoLookback';
import {
  loadAppliedBankTxIds,
  loadBankTxInbox,
  markBankTxApplied,
  matchBankTransaction,
  mergeBankTransactions,
  parseStatementRows,
  saveBankTxInbox,
  type BankStatementTransaction,
  type BankTransactionMatch,
} from '../../utils/cassoBankSync';

interface BankSyncStatus {
  configured: boolean;
  mode: 'v3' | 'v2' | 'none';
  webhookConfigured: boolean;
  bankAccountConfigured: boolean;
}

export interface BankTransactionInboxModalProps {
  projects: Project[];
  currentUser: UserAccount;
  onClose: () => void;
  onAddExpense: (
    projectId: string,
    item: ExpenseItem
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
  onConfirmClientPaymentStage: (
    projectId: string,
    payload: { stage: ClientPaymentStageKey; actualAmount: number; receivedDate: string; voucherNumber?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onConfirmPaymentRequestPaid: (
    projectId: string,
    requestId: string,
    payload: {
      paidAmount: number;
      paidDate: string;
      voucherNumber?: string;
      fromBankReceipt?: boolean;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onKt02AddInstallment: (
    projectId: string,
    entryId: string,
    payload: {
      label?: string;
      amount: number;
      date: string;
      note?: string;
      fromBankReceipt?: boolean;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string } | void;
}

function asResult(value: unknown): { ok: boolean; error?: string } {
  if (!value || typeof value !== 'object') return { ok: true };
  const rec = value as { ok?: boolean; error?: string };
  return { ok: rec.ok !== false, error: rec.error };
}

export function BankTransactionInboxModal({
  projects,
  currentUser,
  onClose,
  onAddExpense,
  onConfirmClientPaymentStage,
  onConfirmPaymentRequestPaid,
  onKt02AddInstallment,
}: BankTransactionInboxModalProps) {
  const [status, setStatus] = useState<BankSyncStatus | null>(null);
  const [items, setItems] = useState<BankStatementTransaction[]>(() => loadBankTxInbox());
  const [applied, setApplied] = useState<string[]>(() => loadAppliedBankTxIds());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'IN' | 'OUT' | 'OPEN'>('OPEN');
  const [drafts, setDrafts] = useState<Record<string, { projectId: string; stage: ClientPaymentStageKey | '' }>>({});
  const defaultRange = defaultCassoLookbackRange();
  const [fromDate, setFromDate] = useState(defaultRange.fromDate);
  const [toDate, setToDate] = useState(defaultRange.toDate);

  const matches = useMemo(() => {
    const map = new Map<string, BankTransactionMatch>();
    for (const tx of items) map.set(tx.id, matchBankTransaction(tx, projects));
    return map;
  }, [items, projects]);

  const visible = items.filter((tx) => {
    const match = matches.get(tx.id);
    const done = applied.includes(tx.id) || match?.kind === 'ALREADY_RECORDED';
    if (filter === 'OPEN') return !done;
    if (filter === 'IN') return tx.direction === 'IN';
    if (filter === 'OUT') return tx.direction === 'OUT';
    return true;
  });

  const readJson = async (res: Response) => {
    const text = await res.text();
    try {
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new Error(
        res.ok
          ? 'Máy chủ đồng bộ trả về dữ liệu không đọc được.'
          : `Máy chủ đồng bộ lỗi HTTP ${res.status}.`
      );
    }
  };

  const refreshStatus = async () => {
    try {
      const res = await fetch('/api/bank-sync');
      const data = (await readJson(res)) as BankSyncStatus & {
        ok?: boolean;
        error?: string;
        webhookTransactions?: BankStatementTransaction[];
      };
      if (!res.ok || data?.ok === false) {
        setStatus({
          configured: false,
          mode: 'none',
          webhookConfigured: false,
          bankAccountConfigured: false,
        });
        setMessage(data.error || `Máy chủ đồng bộ lỗi HTTP ${res.status}.`);
        return;
      }
      setStatus({
        configured: Boolean(data.configured),
        mode: data.mode || 'none',
        webhookConfigured: Boolean(data.webhookConfigured),
        bankAccountConfigured: Boolean(data.bankAccountConfigured),
      });
      if (Array.isArray(data.webhookTransactions) && data.webhookTransactions.length > 0) {
        setItems((prev) => {
          const next = mergeBankTransactions(prev, data.webhookTransactions || []);
          const saved = saveBankTxInbox(next);
          if (!saved.ok) setMessage(saved.error);
          return next;
        });
      }
    } catch (err) {
      setStatus({
        configured: false,
        mode: 'none',
        webhookConfigured: false,
        bankAccountConfigured: false,
      });
      setMessage(err instanceof Error ? err.message : 'Không gọi được máy chủ đồng bộ ngân hàng.');
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  const persistItems = (next: BankStatementTransaction[]) => {
    setItems(next);
    const saved = saveBankTxInbox(next);
    if (!saved.ok) setMessage(saved.error);
    return saved.ok;
  };

  const handlePull = async () => {
    if (!fromDate || !toDate) {
      setMessage('Chọn đủ từ ngày và đến ngày trước khi lấy sao kê.');
      return;
    }
    if (fromDate > toDate) {
      setMessage('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/bank-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceSync: true, fromDate, toDate }),
      });
      const data = (await readJson(res)) as {
        ok?: boolean;
        error?: string;
        note?: string;
        transactions?: BankStatementTransaction[];
        configured?: boolean;
        mode?: BankSyncStatus['mode'];
        fromDate?: string;
        toDate?: string;
      };
      if (!res.ok || data.ok === false) {
        const rawError = data.error || 'Chưa lấy được sao kê từ Casso.';
        setMessage(
          /429|giới hạn số lần lấy sao kê/i.test(rawError)
            ? 'Casso đang giới hạn số lần lấy sao kê. Đợi khoảng 1 phút rồi bấm lại.'
            : rawError
        );
        return;
      }
      const next = mergeBankTransactions(items, data.transactions || []);
      const saved = persistItems(next);
      if (saved) {
        const pulledFrom = data.fromDate || fromDate;
        const pulledTo = data.toDate || toDate;
        setMessage(
          data.note ||
            `Đã lấy ${data.transactions?.length || 0} giao dịch từ ${pulledFrom} đến ${pulledTo}. Kiểm tra từng dòng rồi mới ghi sổ.`
        );
      }
      await refreshStatus();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Không gọi được máy chủ đồng bộ ngân hàng.');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File) => {
    setBusy(true);
    setMessage('');
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true }) as unknown[][];
      const parsed = parseStatementRows(rows);
      if (parsed.length === 0) {
        setMessage('Không đọc được dòng giao dịch. File cần có cột ngày và số tiền / ghi nợ / ghi có.');
        return;
      }
      const saved = persistItems(mergeBankTransactions(items, parsed));
      if (saved) {
        setMessage(`Đã nhập ${parsed.length} giao dịch từ file sao kê. Chưa ghi vào sổ cho đến khi xác nhận.`);
      }
    } catch {
      setMessage('Không đọc được file sao kê. Dùng file Excel hoặc CSV xuất từ Techcombank.');
    } finally {
      setBusy(false);
    }
  };

  const resolveDraft = (tx: BankStatementTransaction, match: BankTransactionMatch) => {
    const draft = drafts[tx.id];
    return {
      projectId: draft?.projectId || match.projectId || '',
      stage: (draft?.stage || match.stage || '') as ClientPaymentStageKey | '',
    };
  };

  const handleConfirm = async (tx: BankStatementTransaction) => {
    const match = matches.get(tx.id);
    if (!match) return;
    const draft = resolveDraft(tx, match);
    if (!draft.projectId) {
      setMessage('Chọn dự án trước khi ghi sổ.');
      return;
    }

    setBusy(true);
    setMessage('');
    try {
      let result: { ok: boolean; error?: string } = { ok: true };

      if (tx.direction === 'IN') {
        if (!draft.stage) {
          setMessage('Chọn đợt thu chủ đầu tư trước khi ghi.');
          setBusy(false);
          return;
        }
        result = await onConfirmClientPaymentStage(draft.projectId, {
          stage: draft.stage,
          actualAmount: tx.amount,
          receivedDate: tx.date,
          voucherNumber: tx.reference,
        });
      } else if (match.kind === 'DNTT_OUT' && match.paymentRequestId && match.projectId === draft.projectId) {
        result = await onConfirmPaymentRequestPaid(draft.projectId, match.paymentRequestId, {
          paidAmount: tx.amount,
          paidDate: tx.date,
          voucherNumber: tx.reference,
          fromBankReceipt: true,
        });
      } else if (match.kind === 'KT02_OUT' && match.kt02EntryId && match.projectId === draft.projectId) {
        result = asResult(
          await onKt02AddInstallment(draft.projectId, match.kt02EntryId, {
            label: `Sao kê NH ${tx.reference}`,
            amount: tx.amount,
            date: tx.date,
            note: `${tx.reference} ${tx.description}`.trim(),
            fromBankReceipt: true,
          })
        );
      } else if (match.kind === 'EXPENSE_ATTACH' && match.expenseId && match.projectId === draft.projectId) {
        const project = projects.find((item) => item.id === draft.projectId);
        const existing = project?.expenses.find((item) => item.id === match.expenseId);
        if (!existing) {
          setMessage('Không tìm thấy khoản chi phí đã khai báo để gắn sao kê.');
          setBusy(false);
          return;
        }
        result = asResult(
          await onAddExpense(draft.projectId, {
            ...existing,
            companyPrepaidVoucher: existing.companyPrepaidVoucher || tx.reference,
            companyPrepaidDate: existing.companyPrepaidDate || tx.date,
            recipientName: existing.recipientName || tx.counterpartyName || undefined,
            note: [existing.note, `${tx.reference} · ${tx.description}`].filter(Boolean).join(' · '),
          })
        );
      } else if (match.kind === 'ALREADY_RECORDED') {
        result = { ok: true };
      } else {
        const expense: ExpenseItem = {
          id: `exp-bank-${tx.reference || Date.now()}`,
          category: match.expenseCategory || 'Chi phí khác',
          description: `[Sao kê NH] ${tx.counterpartyName || tx.description || tx.reference}`,
          preTaxAmount: tx.amount,
          vatPercent: 0,
          tncnPercent: 0,
          approvalStatus: 'Đã duyệt',
          enteredBy: currentUser.name,
          enteredById: currentUser.id,
          enteredByRole: currentUser.role,
          attachmentName: '',
          date: tx.date,
          companyPrepaidVoucher: tx.reference,
          recipientName: tx.counterpartyName || undefined,
          bankAccountNumber: tx.counterpartyAccount || undefined,
          bankName: tx.bankName || 'Techcombank',
          note: `${tx.reference} · ${tx.description}`.trim(),
          isNoPersonalTransfer: true,
        };
        result = asResult(await onAddExpense(draft.projectId, expense));
      }

      if (!result.ok) {
        setMessage(result.error || 'Không ghi được giao dịch vào sổ.');
        return;
      }

      markBankTxApplied(tx.id);
      setApplied(loadAppliedBankTxIds());
      setMessage(`Đã ghi ${tx.reference} vào sổ dự án.`);
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = (tx: BankStatementTransaction) => {
    markBankTxApplied(tx.id);
    setApplied(loadAppliedBankTxIds());
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/55 flex items-end md:items-center justify-center p-0 md:p-4">
      <div className="bg-white w-full md:max-w-5xl md:rounded-2xl rounded-t-2xl shadow-2xl max-h-[96vh] flex flex-col">
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
              <Landmark className="w-5 h-5 text-sky-700" />
              Sao kê ngân hàng
            </div>
            <p className="text-xs text-slate-600 mt-1 leading-5">
              Lấy giao dịch Techcombank rồi đối chiếu. Mặc định kéo {CASSO_DEFAULT_LOOKBACK_DAYS} ngày gần nhất. Kế toán xác nhận từng dòng mới ghi vào thu chủ đầu tư, ĐNTT, KT-02 hoặc chi phí.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-600"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-slate-100 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-600">
              Từ ngày
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="mt-1 block border border-slate-300 rounded-lg px-2 py-2 text-sm bg-white"
              />
            </label>
            <label className="text-xs text-slate-600">
              Đến ngày
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="mt-1 block border border-slate-300 rounded-lg px-2 py-2 text-sm bg-white"
              />
            </label>
            <button
              type="button"
              onClick={() => void handlePull()}
              disabled={busy}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Lấy sao kê Casso
            </button>
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 text-white text-sm font-semibold cursor-pointer">
              <Upload className="w-4 h-4" />
              Nhập file Techcombank
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          <div className="text-xs text-slate-600 leading-5">
            {status?.configured
              ? `Casso đã gắn trên máy chủ (${status.mode.toUpperCase()}).`
              : 'Chưa có khóa Casso trên máy chủ. Vẫn nhập được file sao kê Excel/CSV xuất từ Techcombank.'}
            {status?.configured && !status.webhookConfigured
              ? ' Webhook chưa gắn mã bảo mật; nút lấy sao kê vẫn dùng được.'
              : ''}
          </div>

          {message ? (
            <div className="text-sm text-slate-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {message}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['OPEN', 'Chưa ghi'],
                ['IN', 'Tiền vào'],
                ['OUT', 'Tiền ra'],
                ['ALL', 'Tất cả'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold ${
                  filter === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-auto px-3 py-3 space-y-3">
          {visible.length === 0 ? (
            <div className="text-sm text-slate-600 px-2 py-8 text-center">
              Chưa có giao dịch trong hộp thư. Bấm lấy sao kê Casso hoặc nhập file Techcombank.
            </div>
          ) : (
            visible.map((tx) => {
              const match = matches.get(tx.id) || matchBankTransaction(tx, projects);
              const done = applied.includes(tx.id) || match.kind === 'ALREADY_RECORDED';
              const draft = resolveDraft(tx, match);
              return (
                <div
                  key={tx.id}
                  className="border border-slate-200 rounded-xl p-3 bg-slate-50/70"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        {tx.direction === 'IN' ? (
                          <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <ArrowUpRight className="w-4 h-4 text-rose-600" />
                        )}
                        <span>{tx.direction === 'IN' ? 'Tiền vào' : 'Tiền ra'}</span>
                        <span className={tx.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'}>
                          {formatVND(tx.amount)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-1">
                        {formatDateVN(tx.date)} · {tx.reference}
                        {tx.counterpartyName ? ` · ${tx.counterpartyName}` : ''}
                      </div>
                      <div className="text-sm text-slate-800 mt-1 break-words">{tx.description || 'Không có nội dung'}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-semibold text-slate-700">{match.label}</div>
                      <div className="text-[11px] text-slate-500 mt-1 max-w-[180px]">{match.reason}</div>
                    </div>
                  </div>

                  {!done ? (
                    <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2">
                      <select
                        className="border border-slate-300 rounded-lg px-2 py-2 text-sm bg-white"
                        value={draft.projectId}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [tx.id]: { projectId: e.target.value, stage: draft.stage },
                          }))
                        }
                      >
                        <option value="">Chọn dự án</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} · {p.name}
                          </option>
                        ))}
                      </select>

                      {tx.direction === 'IN' ? (
                        <select
                          className="border border-slate-300 rounded-lg px-2 py-2 text-sm bg-white"
                          value={draft.stage}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [tx.id]: {
                                projectId: draft.projectId,
                                stage: e.target.value as ClientPaymentStageKey | '',
                              },
                            }))
                          }
                        >
                          <option value="">Chọn đợt thu</option>
                          <option value="ADVANCE_1">{getClientPaymentStageLabel('ADVANCE_1')}</option>
                          <option value="PAYMENT_2">{getClientPaymentStageLabel('PAYMENT_2')}</option>
                          <option value="SETTLEMENT">{getClientPaymentStageLabel('SETTLEMENT')}</option>
                        </select>
                      ) : (
                        <div className="text-xs text-slate-600 flex items-center px-1">
                          {match.kind === 'DNTT_OUT'
                            ? match.alreadyPaid
                              ? 'ĐNTT đã thanh toán. Sẽ gắn mã sao kê vào hồ sơ đã có'
                              : 'Sẽ ghi sổ từ biên lai, kể cả khi ĐNTT chưa duyệt trên app'
                            : match.kind === 'KT02_OUT'
                            ? 'Sẽ ghi đợt chi KT-02 từ biên lai ngân hàng'
                            : match.kind === 'EXPENSE_ATTACH'
                            ? 'Sẽ gắn mã sao kê vào khoản chi phí đã khai báo'
                            : 'Sẽ ghi chi phí dự án'}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirm(tx)}
                          className="flex-1 px-3 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold disabled:opacity-60"
                        >
                          Xác nhận ghi sổ
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSkip(tx)}
                          className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm font-semibold text-slate-700"
                        >
                          Bỏ qua
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 text-xs font-semibold text-emerald-700">Đã xử lý</div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
