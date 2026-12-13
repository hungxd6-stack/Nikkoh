import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
  X,
  CheckSquare,
  Square,
  Wallet,
  ShoppingCart,
  Receipt,
  Building2,
} from 'lucide-react';
import {
  buildKt02ParseResultFromWorkbook,
  parseKt02Workbook,
  type Kt02ExcelParseResult,
  type Kt02ImportApplyOptions,
  type Kt02ImportClassification,
  type Kt02ImportPaymentStatus,
  type Kt02ImportedRowItem,
} from '../utils/kt02ExcelImporter';
import { formatVND } from '../utils/formatters';

export interface Kt02ImportConfirmPayload {
  parseResult: Kt02ExcelParseResult;
  items: Kt02ImportedRowItem[];
  options: Kt02ImportApplyOptions;
}

interface Kt02ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectLabel?: string;
  mode: 'create' | 'existing';
  isAccountantDelegated?: boolean;
  onConfirmImport: (payload: Kt02ImportConfirmPayload) => void;
}

const CLASSIFICATION_OPTIONS: {
  value: Kt02ImportClassification;
  label: string;
}[] = [
  { value: 'SUBCONTRACTOR', label: 'Nhà thầu phụ' },
  { value: 'LABOR', label: 'Tổ thợ (TNCN 10%)' },
  { value: 'SUPPLIER', label: 'Vật tư / Thiết bị' },
  { value: 'SITE_ADVANCE', label: 'Tạm ứng công trường' },
  { value: 'OTHER', label: 'Chi phí khác' },
];

const PAYMENT_STATUS_OPTIONS: {
  value: Kt02ImportPaymentStatus;
  label: string;
}[] = [
  { value: 'PAID_100', label: 'ĐÃ TT 100%' },
  { value: 'PARTIAL_PAID', label: 'ĐÃ TT Lần 1 (Còn nợ)' },
  { value: 'UNPAID', label: 'CHƯA TT' },
];

export const Kt02ExcelImportModal: React.FC<Kt02ExcelImportModalProps> = ({
  isOpen,
  onClose,
  projectLabel,
  mode,
  isAccountantDelegated = false,
  onConfirmImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parseResult, setParseResult] = useState<Kt02ExcelParseResult | null>(null);
  const [items, setItems] = useState<Kt02ImportedRowItem[]>([]);
  const [applyClientContract, setApplyClientContract] = useState(true);
  const [isReading, setIsReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const stats = useMemo(() => {
    const selected = items.filter((it) => it.selected);
    const paidRows = selected.filter(
      (it) => it.classification !== 'SITE_ADVANCE' && it.paymentStatus === 'PAID_100'
    );
    const pendingPoRows = selected.filter(
      (it) => it.classification !== 'SITE_ADVANCE' && it.paymentStatus !== 'PAID_100'
    );
    const advanceRows = selected.filter((it) => it.classification === 'SITE_ADVANCE');
    const warningRows = items.filter((it) => it.hasPaidMismatchWarning);

    const totalContract = selected.reduce((s, it) => s + it.contractTotal, 0);
    const totalPaid = selected.reduce((s, it) => s + it.paidAmount, 0);
    const totalRemaining = selected.reduce((s, it) => s + it.remainingAmount, 0);

    return {
      totalRows: items.length,
      selectedCount: selected.length,
      paidCount: paidRows.length,
      pendingPoCount: pendingPoRows.length,
      advanceCount: advanceRows.length,
      warningCount: warningRows.length,
      totalContract,
      totalPaid,
      totalRemaining,
    };
  }, [items]);

  if (!isOpen) return null;

  const handleFileSelected = async (file: File) => {
    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith('.xlsx') &&
      !lowerName.endsWith('.xls') &&
      !lowerName.endsWith('.xlsm')
    ) {
      setReadError('Vui lòng chọn đúng file Excel định dạng .xlsx hoặc .xls (Form KT-02).');
      return;
    }

    setReadError(null);
    setIsReading(true);
    try {
      const buffer = await file.arrayBuffer();
      const raw = parseKt02Workbook(buffer);
      const parsed = buildKt02ParseResultFromWorkbook(raw, file.name);
      setParseResult(parsed);
      setItems(parsed.items);
      setApplyClientContract(parsed.clientContract.found);
    } catch (err) {
      console.error('KT-02 Excel parse error:', err);
      setReadError(
        'Không thể đọc file Excel này. Vui lòng kiểm tra file không bị mật khẩu bảo vệ hoặc bị hỏng.'
      );
    } finally {
      setIsReading(false);
    }
  };

  const toggleSelectAll = () => {
    const allSelected = items.length > 0 && items.every((it) => it.selected);
    setItems((prev) => prev.map((it) => ({ ...it, selected: !allSelected })));
  };

  const toggleItemSelected = (id: string) => {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, selected: !it.selected } : it))
    );
  };

  const updateItemClassification = (
    id: string,
    classification: Kt02ImportClassification
  ) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const isLabor = classification === 'LABOR';
        const isAdvance = classification === 'SITE_ADVANCE';
        const isTncnApplicable = isLabor && it.contractTotal >= 5_000_000;
        const net = isLabor
          ? isTncnApplicable
            ? Math.round(it.contractTotal * 0.9)
            : it.contractTotal
          : 0;
        const tax = isLabor ? Math.max(0, it.contractTotal - net) : 0;
        return {
          ...it,
          classification,
          isTncn10: isTncnApplicable,
          laborNetAmount: net,
          laborTncnTax: tax,
          vatPercent: isLabor || isAdvance ? 0 : it.vatPercent,
          includesVat: isLabor || isAdvance ? false : it.includesVat,
          advanceDisbursed: isAdvance ? it.advanceDisbursed || it.contractTotal : 0,
          advanceRemaining: isAdvance
            ? it.advanceRemaining || Math.max(0, (it.advanceDisbursed || it.contractTotal) - it.advanceSettled)
            : 0,
        };
      })
    );
  };

  const updateItemPaymentStatus = (
    id: string,
    paymentStatus: Kt02ImportPaymentStatus
  ) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        if (paymentStatus === 'PAID_100') {
          return {
            ...it,
            paymentStatus,
            paidAmount: it.contractTotal,
            remainingAmount: 0,
          };
        }
        if (paymentStatus === 'UNPAID') {
          return {
            ...it,
            paymentStatus,
            paidAmount: 0,
            remainingAmount: it.contractTotal,
          };
        }
        // PARTIAL_PAID: giữ nguyên paidAmount nếu hợp lệ, ngược lại dùng rawPaidAmount
        const fallbackPaid =
          it.paidAmount > 0 && it.paidAmount < it.contractTotal
            ? it.paidAmount
            : it.rawPaidAmount > 0 && it.rawPaidAmount < it.contractTotal
            ? it.rawPaidAmount
            : Math.round(it.contractTotal * 0.5);
        return {
          ...it,
          paymentStatus,
          paidAmount: fallbackPaid,
          remainingAmount: Math.max(0, it.contractTotal - fallbackPaid),
        };
      })
    );
  };

  const handleConfirm = () => {
    if (!parseResult) return;
    if (stats.selectedCount === 0 && !(applyClientContract && parseResult.clientContract.found)) {
      setReadError('Vui lòng chọn ít nhất 1 dòng dữ liệu để nạp vào dự án.');
      return;
    }
    onConfirmImport({
      parseResult,
      items,
      options: {
        applyClientContract: applyClientContract && parseResult.clientContract.found,
      },
    });
    onClose();
  };

  const poHandlerLabel = isAccountantDelegated
    ? 'Kế toán kiêm nhiệm PO'
    : 'Purchasing';

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/65 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-3.5 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold tracking-tight truncate">
                Import File Excel Form KT-02 — Đối soát & Nạp tự động
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {projectLabel
                  ? `Dự án: ${projectLabel}`
                  : 'Khởi tạo nhanh dữ liệu công nợ & thanh toán cho dự án đã kết thúc'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* File Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            className={`rounded-xl border-2 border-dashed p-4 sm:p-5 transition-colors ${
              isDragging
                ? 'border-emerald-500 bg-emerald-50/70'
                : parseResult
                ? 'border-slate-300 bg-slate-50/70'
                : 'border-amber-400 bg-amber-50/50'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white border border-slate-200 text-emerald-700 shadow-xs">
                  <Upload className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {parseResult
                      ? `Đã đọc file: ${parseResult.fileName} (Sheet: ${parseResult.sheetName})`
                      : 'Tải lên File Excel Form KT-02 (.xlsx / .xls)'}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Tự động nhận diện khối nhà thầu 2 dòng, tách Tổ thợ (TNCN 10%), Công ty có/không VAT, Tạm ứng chưa hoàn ứng và dòng Hợp đồng Chủ đầu tư thanh toán.
                  </p>
                </div>
              </div>
              <div className="shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.xlsm"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileSelected(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isReading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  {isReading
                    ? 'Đang phân tích Excel...'
                    : parseResult
                    ? 'Chọn file KT-02 khác'
                    : 'Chọn File Excel KT-02'}
                </button>
              </div>
            </div>
            {readError && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{readError}</span>
              </div>
            )}
          </div>

          {parseResult && (
            <>
              {/* Client Contract Strip */}
              {parseResult.clientContract.found && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Building2 className="h-5 w-5 text-sky-700 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wide text-sky-900">
                        Hợp đồng Chủ đầu tư thanh toán (từ dòng cuối KT-02)
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-800 font-mono-tabular">
                        <span>
                          Giá trị HĐ CĐT:{' '}
                          <strong className="text-slate-950">
                            {formatVND(parseResult.clientContract.contractValue)}
                          </strong>
                        </span>
                        <span>
                          CĐT đã thanh toán:{' '}
                          <strong className="text-emerald-700">
                            {formatVND(parseResult.clientContract.paidAmount)}
                          </strong>
                        </span>
                        <span>
                          CĐT còn lại:{' '}
                          <strong className="text-amber-700">
                            {formatVND(parseResult.clientContract.remainingAmount)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-sky-950 cursor-pointer shrink-0 bg-white px-3 py-1.5 rounded-lg border border-sky-200">
                    <input
                      type="checkbox"
                      checked={applyClientContract}
                      onChange={(e) => setApplyClientContract(e.target.checked)}
                      className="h-4 w-4 rounded border-sky-400 text-sky-700 focus:ring-sky-500"
                    />
                    Cập nhật Giá trị HĐ & Đã thu CĐT
                  </label>
                </div>
              )}

              {/* Warnings Banner (e.g. CHƯA TT mismatch auto-correction) */}
              {parseResult.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>
                      Cảnh báo đối soát & Tự động hiệu chỉnh ({parseResult.warnings.length})
                    </span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900/90">
                    {parseResult.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4 Compact Summary KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Tổng dòng chọn nạp
                  </div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span className="text-lg font-extrabold text-slate-900 font-mono-tabular">
                      {stats.selectedCount} / {stats.totalRows}
                    </span>
                    <span className="text-[11px] font-mono-tabular font-semibold text-slate-600">
                      {formatVND(stats.totalContract)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    ĐÃ TT 100% → KT-02 & Danh bạ
                  </div>
                  <div className="mt-1 text-lg font-extrabold text-emerald-800 font-mono-tabular">
                    {stats.paidCount} khoản
                  </div>
                  <div className="text-[10px] text-emerald-700">
                    Đóng dấu ĐÃ THANH TOÁN, không tạo PO thừa
                  </div>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                    <ShoppingCart className="h-3.5 w-3.5" />
                    CHƯA TT / TT Lần 1 → Tạo PO
                  </div>
                  <div className="mt-1 text-lg font-extrabold text-amber-900 font-mono-tabular">
                    {stats.pendingPoCount} PO mới
                  </div>
                  <div className="text-[10px] text-amber-800">
                    Bật thông báo & huy hiệu đỏ tới {poHandlerLabel}
                  </div>
                </div>

                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900">
                    <Wallet className="h-3.5 w-3.5" />
                    Tạm ứng chưa hoàn ứng
                  </div>
                  <div className="mt-1 text-lg font-extrabold text-indigo-900 font-mono-tabular">
                    {stats.advanceCount} khoản
                  </div>
                  <div className="text-[10px] text-indigo-800">
                    Đưa thẳng vào Sổ Tạm ứng & Hoàn ứng CT
                  </div>
                </div>
              </div>

              {/* Reconciliation Preview Table */}
              <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <Receipt className="h-4 w-4 text-slate-600" />
                    Bảng Đối soát Chi tiết Trước Khi Nạp ({items.length} mục)
                  </div>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {items.length > 0 && items.every((it) => it.selected) ? (
                      <>
                        <CheckSquare className="h-3.5 w-3.5 text-emerald-700" />
                        Bỏ chọn tất cả
                      </>
                    ) : (
                      <>
                        <Square className="h-3.5 w-3.5 text-slate-500" />
                        Chọn tất cả
                      </>
                    )}
                  </button>
                </div>

                <div className="overflow-x-auto max-h-[38vh]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-bold text-slate-700 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 w-9 text-center">Chọn</th>
                        <th className="py-2 px-2.5 min-w-[210px]">
                          Nhà thầu / Đối tác & Hạng mục
                        </th>
                        <th className="py-2 px-2.5 min-w-[155px]">Phân loại & Thuế</th>
                        <th className="py-2 px-2.5 text-right min-w-[120px]">
                          Giá trị HĐ / Gross
                        </th>
                        <th className="py-2 px-2.5 text-right min-w-[115px]">
                          Đã TT / Đã ứng
                        </th>
                        <th className="py-2 px-2.5 text-right min-w-[115px]">
                          Còn lại
                        </th>
                        <th className="py-2 px-2.5 min-w-[155px]">
                          Trạng thái & Đích nạp
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((item) => {
                        const isAdvance = item.classification === 'SITE_ADVANCE';
                        const isLabor = item.classification === 'LABOR';
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors ${
                              !item.selected
                                ? 'bg-slate-50/70 opacity-55'
                                : item.hasPaidMismatchWarning
                                ? 'bg-amber-50/60'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center align-top">
                              <input
                                type="checkbox"
                                checked={item.selected}
                                onChange={() => toggleItemSelected(item.id)}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-500 cursor-pointer"
                              />
                            </td>

                            <td className="py-2.5 px-2.5 align-top">
                              <div className="font-bold text-slate-900 leading-snug">
                                <span className="text-slate-400 font-normal mr-1">
                                  #{item.stt}
                                </span>
                                {item.vendorName}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                                {item.workScope}
                              </div>
                              {item.rawNote && (
                                <div className="mt-1 text-[10px] text-slate-500">
                                  Ghi chú Excel: <span className="font-medium text-slate-700">{item.rawNote}</span>
                                </div>
                              )}
                              {item.hasPaidMismatchWarning && (
                                <div className="mt-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Đã sửa Đã TT ({formatVND(item.rawPaidAmount)} → 0 đ) do ghi CHƯA TT
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-2.5 align-top space-y-1">
                              <select
                                value={item.classification}
                                onChange={(e) =>
                                  updateItemClassification(
                                    item.id,
                                    e.target.value as Kt02ImportClassification
                                  )
                                }
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none"
                              >
                                {CLASSIFICATION_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              {isLabor && item.isTncn10 && (
                                <div className="text-[10px] font-mono-tabular text-sky-900 bg-sky-50 border border-sky-200 rounded px-1.5 py-1 leading-tight">
                                  Net: <strong>{formatVND(item.laborNetAmount)}</strong>
                                  <br />
                                  TNCN 10%: <strong>{formatVND(item.laborTncnTax)}</strong>
                                </div>
                              )}
                              {!isLabor && !isAdvance && (
                                <div className="text-[10px] text-slate-600">
                                  {item.includesVat && item.vatPercent > 0
                                    ? `Bao gồm VAT ${item.vatPercent}%`
                                    : 'Không bao gồm VAT'}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-2.5 text-right align-top font-mono-tabular font-bold text-slate-900">
                              {formatVND(item.contractTotal)}
                            </td>

                            <td className="py-2.5 px-2.5 text-right align-top font-mono-tabular font-semibold text-emerald-700">
                              {formatVND(item.paidAmount)}
                            </td>

                            <td className="py-2.5 px-2.5 text-right align-top font-mono-tabular font-bold text-rose-700">
                              {formatVND(item.remainingAmount)}
                            </td>

                            <td className="py-2.5 px-2.5 align-top space-y-1">
                              {!isAdvance ? (
                                <select
                                  value={item.paymentStatus}
                                  onChange={(e) =>
                                    updateItemPaymentStatus(
                                      item.id,
                                      e.target.value as Kt02ImportPaymentStatus
                                    )
                                  }
                                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none"
                                >
                                  {PAYMENT_STATUS_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="inline-block rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                  Chưa hoàn ứng
                                </span>
                              )}

                              <div>
                                {isAdvance ? (
                                  <span className="inline-block text-[10px] font-bold text-indigo-700">
                                    → Sổ Tạm ứng CT
                                  </span>
                                ) : item.paymentStatus === 'PAID_100' ? (
                                  <span className="inline-block rounded border border-rose-500 bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-700">
                                    ĐÃ THANH TOÁN
                                  </span>
                                ) : (
                                  <span className="inline-block text-[10px] font-bold text-amber-800">
                                    → KT-02 + Tạo PO ({poHandlerLabel})
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-600">
            {mode === 'existing'
              ? 'Chống trùng lặp tự động: Dọn các bản ghi Import KT-02 cũ (giữ nguyên 100% dữ liệu nhập tay) trước khi ghi mới lên Supabase.'
              : 'Dữ liệu KT-02 sẽ được gắn tự động ngay khi khởi tạo dự án.'}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={
                !parseResult ||
                (stats.selectedCount === 0 &&
                  !(applyClientContract && parseResult.clientContract.found))
              }
              onClick={handleConfirm}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-45 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              {mode === 'create'
                ? 'Xác nhận Gắn dữ liệu vào Dự án mới'
                : 'Xác nhận Nạp vào Dự án'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
