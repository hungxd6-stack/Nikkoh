import React, { useState } from 'react';
import { CheckCircle2, Plus, Send, Trash2 } from 'lucide-react';
import { ProjectContractor, UserAccount } from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import { calculateTotalContractorQuotes } from '../utils/calculations';

interface ContractorActionResult {
  ok: boolean;
  error?: string;
}

interface ProjectContractorsTableProps {
  contractors: ProjectContractor[];
  currentUser: UserAccount;
  mode: 'draft' | 'live';
  canEdit: boolean;
  containerId?: string;
  highlighted?: boolean;
  onChangeContractors?: (next: ProjectContractor[]) => void;
  onSaveContractorsLive?: (
    next: ProjectContractor[]
  ) => Promise<ContractorActionResult> | ContractorActionResult | void;
  onSendToAccountant?: (
    contractorIds?: string[]
  ) => Promise<ContractorActionResult> | ContractorActionResult | void;
  onAccountantConfirm?: (
    contractorId: string
  ) => Promise<ContractorActionResult> | ContractorActionResult | void;
}

export const ProjectContractorsTable: React.FC<ProjectContractorsTableProps> = ({
  contractors,
  currentUser,
  mode,
  canEdit,
  containerId,
  highlighted = false,
  onChangeContractors,
  onSaveContractorsLive,
  onSendToAccountant,
  onAccountantConfirm,
}) => {
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const isAccountant = currentUser.role === 'ACCOUNTANT';
  const totalQuote = calculateTotalContractorQuotes(contractors);
  const hasDraftToTransfer = contractors.some(
    (c) => c.status === 'Dự kiến' && c.name.trim().length > 0
  );

  const handleAddRow = () => {
    const newRow: ProjectContractor = {
      id: `ctr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: '',
      trade: '',
      quotedAmount: 0,
      note: '',
      status: 'Dự kiến',
    };
    const next = [...contractors, newRow];
    setFeedback(null);
    if (mode === 'draft') {
      onChangeContractors?.(next);
    } else {
      void onSaveContractorsLive?.(next);
    }
  };

  const handleUpdateField = (
    id: string,
    field: keyof Pick<ProjectContractor, 'name' | 'trade' | 'quotedAmount' | 'note'>,
    value: string | number
  ) => {
    const next = contractors.map((c) => {
      if (c.id !== id) return c;
      if (field === 'quotedAmount') {
        const num = Number(value);
        return {
          ...c,
          quotedAmount: Number.isFinite(num) && num >= 0 ? Math.round(num) : 0,
        };
      }
      return { ...c, [field]: String(value) };
    });
    setFeedback(null);
    if (mode === 'draft') {
      onChangeContractors?.(next);
    } else {
      void onSaveContractorsLive?.(next);
    }
  };

  const handleRemoveRow = (id: string) => {
    const next = contractors.filter((c) => c.id !== id);
    setFeedback(null);
    if (mode === 'draft') {
      onChangeContractors?.(next);
    } else {
      void onSaveContractorsLive?.(next);
    }
  };

  const handleSendClick = async () => {
    if (!onSendToAccountant || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onSendToAccountant();
      if (res && !res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể chuyển danh sách nhà thầu sang Kế toán.',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Đã chuyển thông tin nhà thầu dự kiến sang Kế toán làm Hợp đồng & Tạm ứng.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmClick = async (contractorId: string) => {
    if (!onAccountantConfirm || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onAccountantConfirm(contractorId);
      if (res && !res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || 'Không thể xác nhận lập HĐ & Tạm ứng.',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: 'Đã xác nhận lập Hợp đồng & Tạm ứng cho nhà thầu.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      id={containerId}
      className={`border rounded-xl bg-white overflow-hidden transition-all duration-300 ${
        highlighted
          ? 'border-amber-500 ring-2 ring-amber-400'
          : 'border-slate-200'
      }`}
    >
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-slate-900">
            Bảng gán Nhà thầu dự kiến &amp; Quy trình chuyển Kế toán
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Tổng Giá chào thầu sẽ tự động cập nhật vào chỉ tiêu Giá thầu phụ dự kiến.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm nhà thầu</span>
            </button>
          )}
          {mode === 'live' && canEdit && (
            <button
              type="button"
              disabled={!hasDraftToTransfer || busy}
              onClick={() => void handleSendClick()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Cập nhật &amp; Gửi Kế toán làm HĐ / Tạm ứng</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`px-4 py-2 text-xs font-medium border-b ${
            feedback.type === 'err'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {contractors.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-500">
          Chưa có nhà thầu dự kiến nào. {canEdit ? 'Bấm "+ Thêm nhà thầu" để khai báo hạng mục thi công.' : ''}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 min-w-[145px]">Tên nhà thầu</th>
                <th className="py-2.5 px-3 min-w-[120px]">Lĩnh vực thi công</th>
                <th className="py-2.5 px-3 text-right min-w-[135px]">Giá chào thầu (VNĐ)</th>
                <th className="py-2.5 px-3 min-w-[125px]">Ghi chú</th>
                <th className="py-2.5 px-3 min-w-[165px]">Trạng thái &amp; Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contractors.map((c, idx) => (
                <tr
                  key={c.id}
                  id={`ctr-row-${c.id}`}
                  className={`align-top transition-colors ${
                    c.status === 'Đã chuyển Kế toán'
                      ? 'bg-amber-50/75 hover:bg-amber-100/70'
                      : 'hover:bg-slate-50/60'
                  }`}
                >
                  <td className="py-2 px-3">
                    {canEdit ? (
                      <input
                        type="text"
                        aria-label={`Tên nhà thầu dòng ${idx + 1}`}
                        value={c.name}
                        onChange={(e) => handleUpdateField(c.id, 'name', e.target.value)}
                        placeholder="VD: Công ty Nội thất Gia Phát"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    ) : (
                      <span className="font-semibold text-slate-900">{c.name || '—'}</span>
                    )}
                  </td>

                  <td className="py-2 px-3">
                    {canEdit ? (
                      <input
                        type="text"
                        aria-label={`Lĩnh vực thi công dòng ${idx + 1}`}
                        value={c.trade}
                        onChange={(e) => handleUpdateField(c.id, 'trade', e.target.value)}
                        placeholder="VD: Đồ gỗ nội thất / MEP"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    ) : (
                      <span className="text-slate-700">{c.trade || '—'}</span>
                    )}
                  </td>

                  <td className="py-2 px-3 text-right">
                    {canEdit ? (
                      <div>
                        <input
                          type="number"
                          aria-label={`Giá chào thầu dòng ${idx + 1}`}
                          min={0}
                          step={1}
                          value={c.quotedAmount}
                          onChange={(e) => handleUpdateField(c.id, 'quotedAmount', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs text-right border border-slate-300 rounded-lg bg-white font-mono-tabular"
                        />
                        <span className="block text-[10px] text-slate-400 font-mono-tabular mt-0.5">
                          {formatVND(c.quotedAmount)}
                        </span>
                      </div>
                    ) : (
                      <span className="font-mono-tabular font-semibold text-slate-900">
                        {formatVND(c.quotedAmount)}
                      </span>
                    )}
                  </td>

                  <td className="py-2 px-3">
                    {canEdit ? (
                      <input
                        type="text"
                        aria-label={`Ghi chú nhà thầu dòng ${idx + 1}`}
                        value={c.note}
                        onChange={(e) => handleUpdateField(c.id, 'note', e.target.value)}
                        placeholder="Điều khoản / tiến độ tạm ứng..."
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    ) : (
                      <span className="text-slate-600">{c.note || '—'}</span>
                    )}
                  </td>

                  <td className="py-2 px-3">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={`text-[11px] font-semibold ${
                          c.status === 'Đã lập HĐ & Tạm ứng'
                            ? 'text-emerald-700'
                            : c.status === 'Đã chuyển Kế toán'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {c.status}
                      </span>

                      <div className="flex items-center gap-1">
                        {mode === 'live' &&
                          isAccountant &&
                          c.status === 'Đã chuyển Kế toán' &&
                          onAccountantConfirm && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmClick(c.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Đã lập HĐ &amp; Tạm ứng</span>
                            </button>
                          )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(c.id)}
                            aria-label={`Xóa nhà thầu ${c.name || `dòng ${idx + 1}`}`}
                            className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
                <td colSpan={2} className="py-2.5 px-3 text-slate-700">
                  Tổng giá chào thầu dự kiến ({contractors.length} nhà thầu)
                </td>
                <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">
                  {formatVND(totalQuote)}
                </td>
                <td colSpan={2} className="py-2.5 px-3 text-[11px] text-slate-500">
                  Tự động đồng bộ vào Giá thầu phụ dự kiến
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
