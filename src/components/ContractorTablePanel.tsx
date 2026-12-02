import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Save,
  Send,
  Trash2,
  Building2,
  FileText,
  UserCheck,
} from 'lucide-react';
import { ProjectContractor, RoleId } from '../types/nikkoh';
import { calculateTotalContractorQuotes } from '../utils/calculations';
import { formatVND } from '../utils/formatters';

interface ContractorTablePanelProps {
  mode: 'draft' | 'live';
  contractors: ProjectContractor[];
  canEdit: boolean;
  viewerRole?: RoleId;
  /** Used in draft mode (ProjectCreateModal / ProjectEditModal) for immediate state binding */
  onChangeDraft?: (next: ProjectContractor[]) => void;
  /** Used in live mode (Workspace) to save contractor edits */
  onSaveLive?: (next: ProjectContractor[]) => void;
  /** Used in live mode to save & send pending contractors to Accountant */
  onSendToAccountant?: (next: ProjectContractor[]) => void;
  /** Used in live mode when Accountant confirms contract & advance prepared */
  onAccountantConfirm?: (contractorId: string) => void;
  /** Whether SUPER_ADMIN or PROJECT_DIRECTOR has delegated subcontractor management to Lead PM */
  allowPmManageSubcontractors?: boolean;
  /** True only for SUPER_ADMIN or assigned/creator PROJECT_DIRECTOR */
  canDelegateToPm?: boolean;
  /** Callback to grant (true) or revoke (false) PM subcontractor management permission */
  onToggleAllowPmSubcontractors?: (allow: boolean) => void;
  /** Optional quick-launch from Overview contractor row to create/open PO */
  onCreatePoForContractor?: (contractor: ProjectContractor) => void;
  title?: string;
}

function createEmptyContractor(): ProjectContractor {
  return {
    id: `ctr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: '',
    trade: '',
    quotedAmount: 0,
    note: '',
    status: 'Dự kiến',
  };
}

export const ContractorTablePanel: React.FC<ContractorTablePanelProps> = ({
  mode,
  contractors,
  canEdit,
  viewerRole,
  onChangeDraft,
  onSaveLive,
  onSendToAccountant,
  onAccountantConfirm,
  allowPmManageSubcontractors = false,
  canDelegateToPm = false,
  onToggleAllowPmSubcontractors,
  onCreatePoForContractor,
  title = 'Bảng Gán Nhà thầu Dự kiến',
}) => {
  const [rows, setRows] = useState<ProjectContractor[]>(contractors);
  const [dirty, setDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string>('');

  useEffect(() => {
    setRows(contractors);
    setDirty(false);
  }, [contractors]);

  const commitRows = (next: ProjectContractor[]) => {
    setRows(next);
    setSavedNotice('');
    if (mode === 'draft') {
      onChangeDraft?.(next);
    } else {
      setDirty(true);
    }
  };

  const handleAddRow = () => {
    commitRows([...rows, createEmptyContractor()]);
  };

  const handleFieldChange = <K extends keyof ProjectContractor>(
    id: string,
    field: K,
    value: ProjectContractor[K]
  ) => {
    commitRows(
      rows.map((r) => (r.id === id ? { ...r, [field]: value } : r))
    );
  };

  const handleRemoveRow = (id: string) => {
    commitRows(rows.filter((r) => r.id !== id));
  };

  const totalQuotes = calculateTotalContractorQuotes(rows);
  const hasUnsentContractors = rows.some(
    (r) => r.name.trim() && r.status === 'Dự kiến'
  );
  const isAccountant = viewerRole === 'ACCOUNTANT';

  return (
    <div
      data-testid="contractor-table-panel"
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-slate-700" />
          <div>
            <h4 className="text-sm font-bold text-slate-900">{title}</h4>
            <p className="text-xs text-slate-500">
              Tổng giá chào thầu dự kiến:{' '}
              <span className="font-mono-tabular font-bold text-slate-900">
                {formatVND(totalQuotes)}
              </span>{' '}
              · {rows.length} nhà thầu
              {isAccountant && canEdit && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  · Kế toán được quyền nhập &amp; đồng bộ trực tiếp sang bảng KT-02
                </span>
              )}
              {!canDelegateToPm && allowPmManageSubcontractors && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  · Đã mở quyền cập nhật nhà thầu cho PM phụ trách
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedNotice && (
            <span
              data-testid="contractor-saved-notice"
              className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md"
            >
              {savedNotice}
            </span>
          )}

          {canDelegateToPm &&
            onToggleAllowPmSubcontractors &&
            (!allowPmManageSubcontractors ? (
              <button
                type="button"
                data-testid="delegate-pm-subcontractors-btn"
                onClick={() => onToggleAllowPmSubcontractors(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <UserCheck className="h-3.5 w-3.5 text-amber-700" />
                Giao quyền cập nhật nhà thầu cho PM
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs">
                <span
                  data-testid="pm-subcontractors-delegated-badge"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-800"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Đã giao quyền cho PM
                </span>
                <span className="text-emerald-300">|</span>
                <button
                  type="button"
                  data-testid="revoke-pm-subcontractors-btn"
                  onClick={() => onToggleAllowPmSubcontractors(false)}
                  className="font-semibold text-rose-700 hover:text-rose-900 hover:underline cursor-pointer"
                >
                  Thu hồi quyền
                </button>
              </div>
            ))}

          {canEdit && (
            <button
              type="button"
              data-testid="contractor-add-row-btn"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm nhà thầu
            </button>
          )}

          {mode === 'live' && canEdit && dirty && onSaveLive && (
            <button
              type="button"
              data-testid="contractor-save-live-btn"
              onClick={() => {
                onSaveLive(rows);
                setDirty(false);
                setSavedNotice('Đã lưu & đồng bộ bảng KT-02');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white cursor-pointer ${
                isAccountant
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-slate-800 hover:bg-slate-900'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              {isAccountant ? 'Lưu & Đồng bộ bảng KT-02' : 'Lưu danh sách'}
            </button>
          )}

          {mode === 'live' &&
            canEdit &&
            !isAccountant &&
            onSendToAccountant &&
            rows.length > 0 && (
              <button
                type="button"
                data-testid="contractor-send-accountant-btn"
                onClick={() => {
                  onSendToAccountant(rows);
                  setDirty(false);
                  setSavedNotice('Đã gửi Kế toán & đồng bộ bảng KT-02');
                }}
                disabled={!hasUnsentContractors && !dirty}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Cập nhật &amp; Gửi Kế toán làm HĐ / Tạm ứng
              </button>
            )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="p-5 text-center text-xs text-slate-500">
          Chưa có nhà thầu dự kiến nào.{' '}
          {canEdit
            ? 'Bấm "+ Thêm nhà thầu" để nhập báo giá thầu phụ và tự động đồng bộ sang bảng chi phí KT-02.'
            : viewerRole === 'PM'
            ? 'Hiện bạn chưa được giao quyền cập nhật nhà thầu. Chờ Giám đốc hoặc GĐDA bấm "Giao quyền cập nhật nhà thầu cho PM".'
            : 'Ban Giám đốc, GĐDA, Kế toán (hoặc PM khi được giao quyền) có thể bổ sung bất cứ lúc nào.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2.5 min-w-[150px]">Tên nhà thầu</th>
                <th className="px-3 py-2.5 min-w-[140px]">Lĩnh vực thi công</th>
                <th className="px-3 py-2.5 min-w-[145px] text-right">
                  Giá chào thầu (VNĐ)
                </th>
                <th className="px-3 py-2.5 min-w-[140px]">Ghi chú</th>
                <th className="px-3 py-2.5 min-w-[165px]">
                  Trạng thái & Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const statusColor =
                  row.status === 'Đã lập HĐ & Tạm ứng'
                    ? 'text-emerald-700'
                    : row.status === 'Đã chuyển Kế toán'
                    ? 'text-amber-700'
                    : 'text-slate-600';

                return (
                  <tr
                    key={row.id}
                    id={`alert-target-contractor-${row.id}`}
                    className={
                      row.status === 'Đã chuyển Kế toán'
                        ? 'bg-amber-50/40'
                        : 'hover:bg-slate-50/60'
                    }
                  >
                    <td className="px-3 py-2">
                      {canEdit ? (
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            handleFieldChange(row.id, 'name', e.target.value)
                          }
                          placeholder="VD: Công ty Nội thất An Cường"
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-800 focus:outline-none"
                        />
                      ) : (
                        <span className="font-semibold text-slate-900">
                          {row.name}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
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
                        <span className="text-slate-700">{row.trade}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={row.quotedAmount}
                          onChange={(e) =>
                            handleFieldChange(
                              row.id,
                              'quotedAmount',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono-tabular text-xs font-semibold text-slate-900 focus:border-slate-800 focus:outline-none"
                        />
                      ) : (
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {formatVND(row.quotedAmount)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {canEdit ? (
                        <input
                          type="text"
                          value={row.note}
                          onChange={(e) =>
                            handleFieldChange(row.id, 'note', e.target.value)
                          }
                          placeholder="Tiến độ, điều khoản tạm ứng..."
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-800 focus:outline-none"
                        />
                      ) : (
                        <span className="text-slate-600">{row.note || '—'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className={`text-xs font-semibold ${statusColor}`}>
                            {row.status}
                          </div>
                          {row.contractPreparedBy && (
                            <div className="text-[11px] text-slate-500">
                              KT: {row.contractPreparedBy}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {mode === 'live' &&
                            onCreatePoForContractor &&
                            row.name.trim() && (
                              <button
                                type="button"
                                onClick={() => onCreatePoForContractor(row)}
                                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <FileText className="h-3.5 w-3.5 text-amber-700" />
                                Lập PO
                              </button>
                            )}
                          {mode === 'live' &&
                            isAccountant &&
                            row.status === 'Đã chuyển Kế toán' &&
                            onAccountantConfirm && (
                              <button
                                type="button"
                                onClick={() => onAccountantConfirm(row.id)}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Đã lập HĐ & Tạm ứng
                              </button>
                            )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.id)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                              title="Xóa nhà thầu"
                              aria-label={`Xóa nhà thầu ${row.name || 'mới'}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
