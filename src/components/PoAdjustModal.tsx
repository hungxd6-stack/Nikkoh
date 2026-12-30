import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { PurchaseOrder } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import {
  calculateLaborNetToGross,
  computePoFinancials,
  formatPoDisplayNumber,
  LABOR_TNCN_EXEMPT_THRESHOLD_VND,
  LaborWorkItemInput,
  laborUnitPriceFromNet,
  syncLaborUnitPriceAndNet,
} from '../utils/purchaseOrders';
import {
  isLaborPoEligibleForUnder5mTncnRelief,
  PoAdjustmentPayload,
  QUICK_TNCN_UNDER_5M_REASON,
} from '../utils/poCancellationAndAdjustment';
import { CurrencyInput } from './CurrencyInput';

interface PoAdjustModalProps {
  po: PurchaseOrder;
  onClose: () => void;
  onSaveAdjustment: (
    payload: PoAdjustmentPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

const OTHER_QUICK_REASONS = [
  'Điều chỉnh lại đơn giá / khối lượng nghiệm thu thực tế',
  'Cập nhật thông tin phạm vi công việc theo thống nhất PM',
  'Điều chỉnh thuế suất VAT / giá trị thanh toán',
];

export const PoAdjustModal: React.FC<PoAdjustModalProps> = ({
  po,
  onClose,
  onSaveAdjustment,
}) => {
  const isLabor = po.partnerType === 'LABOR';
  const oldFin = useMemo(() => computePoFinancials(po), [po]);
  const oldTotalAmount = oldFin.totalAmount;
  const oldTncnTax = isLabor
    ? po.laborTncnTax ??
      (typeof po.laborTotalNet === 'number'
        ? Math.max(0, oldTotalAmount - po.laborTotalNet)
        : 0)
    : 0;
  const eligibleUnder5mRelief = isLaborPoEligibleForUnder5mTncnRelief(po);

  const [partnerName, setPartnerName] = useState(po.partnerName);
  const [workScope, setWorkScope] = useState(po.workScope);
  const [preTaxAmount, setPreTaxAmount] = useState(po.preTaxAmount);
  const [vatPercent, setVatPercent] = useState(po.vatPercent);
  const [laborItems, setLaborItems] = useState<LaborWorkItemInput[]>(() => {
    if (!isLabor) return [];
    if (po.laborWorkItems && po.laborWorkItems.length > 0) {
      return po.laborWorkItems.map((it) => ({
        id: it.id,
        name: it.name,
        quantity: it.quantity,
        unit: it.unit,
        acceptanceCriteria: it.acceptanceCriteria,
        unitPriceNet: it.unitPriceNet || laborUnitPriceFromNet(it.netAmount, it.quantity),
        netAmount: it.netAmount,
        deadline: it.deadline,
      }));
    }
    const inferredNet =
      typeof po.laborTotalNet === 'number' && po.laborTotalNet > 0
        ? po.laborTotalNet
        : oldTncnTax > 0
        ? Math.max(0, oldTotalAmount - oldTncnTax)
        : oldTotalAmount;
    return [
      {
        id: 'labor-item-1',
        name: po.workScope || 'Nhân công thi công',
        quantity: 1,
        unit: 'Gói',
        unitPriceNet: laborUnitPriceFromNet(inferredNet, 1),
        netAmount: inferredNet,
      },
    ];
  });

  const [reason, setReason] = useState(
    eligibleUnder5mRelief ? QUICK_TNCN_UNDER_5M_REASON : ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const laborPreview = useMemo(() => {
    if (!isLabor) return null;
    return calculateLaborNetToGross(laborItems);
  }, [isLabor, laborItems]);

  const newTotalAmount = isLabor
    ? laborPreview?.totalGross ?? 0
    : Math.round(preTaxAmount * (1 + vatPercent / 100));
  const newTncnTax = isLabor ? laborPreview?.tncnTax ?? 0 : 0;
  const deltaAmount = newTotalAmount - oldTotalAmount;
  const nextRevision = (po.revision || 0) + 1;
  const currentDisplayCode = formatPoDisplayNumber(po.poNumber, po.revision);
  const nextDisplayCode = formatPoDisplayNumber(po.poNumber, nextRevision);

  const handleLaborItemChange = (
    idx: number,
    patch: Partial<LaborWorkItemInput>
  ) => {
    setLaborItems((prev) =>
      prev.map((item, i) => (i === idx ? syncLaborUnitPriceAndNet(item, patch) : item))
    );
  };

  const handleAddLaborItem = () => {
    setLaborItems((prev) => [
      ...prev,
      {
        id: `labor-item-${Date.now()}`,
        name: '',
        quantity: 1,
        unit: 'Gói',
        unitPriceNet: 0,
        netAmount: 0,
      },
    ]);
  };

  const handleRemoveLaborItem = (idx: number) => {
    setLaborItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      setError('Vui lòng nhập Lý do điều chỉnh PO (tối thiểu 3 ký tự).');
      return;
    }

    const payload: PoAdjustmentPayload = {
      reason: trimmedReason,
      partnerName: partnerName.trim(),
      workScope: workScope.trim(),
      ...(isLabor
        ? {
            laborWorkItems: laborItems,
            applyUnder5mTncnExemption: (laborPreview?.totalNet ?? 0) < LABOR_TNCN_EXEMPT_THRESHOLD_VND,
          }
        : {
            preTaxAmount,
            vatPercent,
          }),
    };

    setError(null);
    setSubmitting(true);
    try {
      const res = await onSaveAdjustment(payload);
      if (!res.ok) {
        setError(res.error || 'Không thể lưu điều chỉnh PO.');
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Điều chỉnh PO ${currentDisplayCode}`}
      data-testid="po-adjust-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[110] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden text-xs"
      >
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Pencil className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="text-sm font-bold truncate">
                Điều chỉnh PO — {po.poNumber} → Rev.{String(nextRevision).padStart(2, '0')}
              </h3>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5 truncate">
              {po.partnerName} · Lưu vết phiên bản &amp; tự động đồng bộ HĐGKTG, ĐNTT và Chi phí KT-02
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại điều chỉnh PO"
            className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {eligibleUnder5mRelief && (
            <div
              data-testid="po-adjust-under5m-banner"
              className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex items-start gap-2.5 text-emerald-950"
            >
              <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-emerald-900">
                  Phát hiện HĐ nhân công dưới 5.000.000 VNĐ đang bị tính thừa thuế TNCN 10%
                </div>
                <p className="text-[11px] leading-relaxed">
                  Theo quy tắc mới: Tổng thực trả cho thợ (Net){' '}
                  <strong className="font-mono-tabular">
                    {formatVND(laborPreview?.totalNet ?? 0)}
                  </strong>{' '}
                  &lt; 5.000.000 VNĐ được <strong>MIỄN thuế TNCN 10%</strong>. Khi bấm{' '}
                  <strong>Lưu điều chỉnh</strong>, hệ thống tự động đưa Thuế TNCN về{' '}
                  <strong>0 đ</strong>, cập nhật PO sang <strong>{nextDisplayCode}</strong>, đồng bộ lại HĐGKTG &amp; ĐNTT, và{' '}
                  <strong>
                    gỡ bỏ ngay {formatVND(oldTncnTax)} thuế TNCN thừa khỏi Bảng Chi phí KT-02
                  </strong>.
                </p>
              </div>
            </div>
          )}

          {/* Partner & Scope */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tên đối tác / Tổ thợ
              </label>
              <input
                type="text"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Phạm vi công việc
              </label>
              <input
                type="text"
                data-testid="po-adjust-workscope-input"
                value={workScope}
                onChange={(e) => setWorkScope(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Financial inputs */}
          {isLabor ? (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">
                    Bảng hạng mục Nhân công (Nhập theo Thực trả Net)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Tự động: Net &lt; 5.000.000 đ → Miễn TNCN 0% (Gross = Net) · Net ≥ 5.000.000 đ → TNCN 10% (Gross = Net / 0,9)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleAddLaborItem}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm dòng</span>
                </button>
              </div>

              <div className="space-y-2">
                {laborItems.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="space-y-2 bg-white border border-slate-200 rounded-lg p-2"
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) =>
                          handleLaborItemChange(idx, { name: e.target.value })
                        }
                        placeholder="Tên hạng mục..."
                        className="col-span-11 px-2.5 py-1.5 rounded border border-slate-300 text-slate-900 font-medium"
                      />
                      <div className="col-span-1 flex justify-end">
                        <button
                          type="button"
                          disabled={laborItems.length <= 1}
                          onClick={() => handleRemoveLaborItem(idx)}
                          aria-label="Xóa dòng hạng mục"
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <input
                        type="number"
                        min={0.1}
                        step="any"
                        value={item.quantity}
                        onChange={(e) =>
                          handleLaborItemChange(idx, {
                            quantity: Number(e.target.value) || 1,
                          })
                        }
                        aria-label={`Khối lượng hạng mục ${idx + 1}`}
                        className="px-2 py-1.5 rounded border border-slate-300 font-mono-tabular text-center"
                      />
                      <input
                        type="text"
                        value={item.unit}
                        onChange={(e) =>
                          handleLaborItemChange(idx, { unit: e.target.value })
                        }
                        placeholder="ĐVT"
                        aria-label={`Đơn vị tính hạng mục ${idx + 1}`}
                        className="px-2 py-1.5 rounded border border-slate-300 text-center"
                      />
                      <CurrencyInput
                        data-testid={`po-adjust-labor-unit-${idx}`}
                        value={item.unitPriceNet ?? laborUnitPriceFromNet(item.netAmount, item.quantity)}
                        onChangeValue={(val) =>
                          handleLaborItemChange(idx, { unitPriceNet: val })
                        }
                        aria-label={`Đơn giá Net hạng mục ${idx + 1}`}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono-tabular font-bold text-right text-slate-900"
                      />
                      <CurrencyInput
                        data-testid={`po-adjust-labor-net-${idx}`}
                        value={item.netAmount}
                        onChangeValue={(val) =>
                          handleLaborItemChange(idx, { netAmount: val })
                        }
                        aria-label={`Thành tiền Net hạng mục ${idx + 1}`}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono-tabular font-bold text-right text-slate-900"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Giá trị trước thuế (VNĐ)
                </label>
                <CurrencyInput
                  data-testid="po-adjust-pretax-input"
                  value={preTaxAmount}
                  onChangeValue={setPreTaxAmount}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Thuế VAT (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step="0.5"
                  value={vatPercent}
                  onChange={(e) => setVatPercent(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900"
                />
              </div>
            </div>
          )}

          {/* Live Financial Delta Preview */}
          <div
            data-testid="po-adjust-delta-preview"
            className="rounded-xl border border-amber-300 bg-amber-50/75 p-3.5 space-y-2"
          >
            <div className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
              Đối chiếu Giá trị Trước &amp; Sau điều chỉnh (Tự động đồng bộ KT-02)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center font-mono-tabular">
              <div className="rounded-lg bg-white border border-slate-200 p-2.5">
                <div className="text-[10px] font-sans text-slate-500">Giá trị PO hiện tại</div>
                <div className="text-sm font-bold text-slate-700 line-through">
                  {formatVND(oldTotalAmount)}
                </div>
                {isLabor && (
                  <div className="text-[10px] font-sans text-slate-500">
                    Thuế TNCN cũ: <strong>{formatVND(oldTncnTax)}</strong>
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-white border border-amber-300 p-2.5">
                <div className="text-[10px] font-sans text-amber-800 font-semibold">
                  Giá trị mới ({nextDisplayCode})
                </div>
                <div
                  data-testid="po-adjust-new-total"
                  className="text-sm font-extrabold text-slate-950"
                >
                  {formatVND(newTotalAmount)}
                </div>
                {isLabor && (
                  <div
                    data-testid="po-adjust-new-tncn"
                    className="text-[10px] font-sans text-emerald-700 font-semibold"
                  >
                    Thuế TNCN mới: {formatVND(newTncnTax)}{' '}
                    {newTncnTax === 0 ? '(Miễn < 5tr)' : '(10%)'}
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-white border border-emerald-200 p-2.5">
                <div className="text-[10px] font-sans text-slate-500">
                  Chênh lệch chi phí KT-02
                </div>
                <div
                  data-testid="po-adjust-delta-amount"
                  className={`text-sm font-extrabold flex items-center gap-1 ${
                    deltaAmount < 0
                      ? 'text-emerald-700'
                      : deltaAmount > 0
                      ? 'text-rose-700'
                      : 'text-slate-700'
                  }`}
                >
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {deltaAmount > 0 ? `+${formatVND(deltaAmount)}` : formatVND(deltaAmount)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Mandatory Adjustment Reason */}
          <div className="space-y-2">
            <label className="block font-bold text-slate-800">
              Lý do điều chỉnh PO <span className="text-rose-600">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="po-adjust-quick-tncn-reason-btn"
                onClick={() => {
                  setReason(QUICK_TNCN_UNDER_5M_REASON);
                  setError(null);
                }}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-bold cursor-pointer transition-colors ${
                  reason === QUICK_TNCN_UNDER_5M_REASON
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                }`}
              >
                ⚡ {QUICK_TNCN_UNDER_5M_REASON}
              </button>
              {OTHER_QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setReason(preset);
                    setError(null);
                  }}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    reason === preset
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              data-testid="po-adjust-reason-input"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Nhập lý do điều chỉnh PO (bắt buộc để lưu vết lịch sử phiên bản & gửi thông báo Giám đốc / PM)..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200"
            />
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Các ô thông tin thay đổi sẽ được <strong>tô nền vàng nhạt</strong> trên bản xem trước PO, ghi vào mục <strong>🕒 Lịch sử điều chỉnh PO</strong>, và gửi thông báo tự động tới Giám đốc và PM phụ trách.
            </span>
          </div>

          {error && (
            <div
              data-testid="po-adjust-error"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800"
            >
              {error}
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="submit"
              data-testid="po-adjust-save-btn"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-sm cursor-pointer disabled:opacity-55"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {submitting ? 'Đang lưu & đồng bộ...' : `Lưu điều chỉnh (${nextDisplayCode})`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
