import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Filter, RotateCcw, Search, X } from 'lucide-react';

export interface ExcelFilterOption {
  id: string;
  label: string;
  count?: number;
  hasRedDot?: boolean;
}

export type PaymentStatusFilterValue = 'ALL' | 'UNPAID' | 'PAID';

interface ExcelStyleFilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchTestId?: string;
  partnerOptions: ExcelFilterOption[];
  selectedPartnerId: string;
  onSelectPartnerId: (id: string) => void;
  paymentStatus: PaymentStatusFilterValue;
  onSelectPaymentStatus: (status: PaymentStatusFilterValue) => void;
  onlyMyActions?: boolean;
  myActionsCount?: number;
  onToggleOnlyMyActions?: (next: boolean) => void;
  testIdPrefix?: string;
}

const PAYMENT_STATUS_OPTIONS: Array<{ id: PaymentStatusFilterValue; label: string }> = [
  { id: 'ALL', label: 'Tất cả trạng thái' },
  { id: 'UNPAID', label: 'Chưa thanh toán / Đang xử lý' },
  { id: 'PAID', label: 'Đã thanh toán' },
];

export const ExcelStyleFilterBar: React.FC<ExcelStyleFilterBarProps> = ({
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  searchTestId,
  partnerOptions,
  selectedPartnerId,
  onSelectPartnerId,
  paymentStatus,
  onSelectPaymentStatus,
  onlyMyActions = false,
  myActionsCount = 0,
  onToggleOnlyMyActions,
  testIdPrefix = 'excel-filter',
}) => {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside, { passive: true });
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const activePartner = partnerOptions.find((o) => o.id === selectedPartnerId);
  const activePayment = PAYMENT_STATUS_OPTIONS.find((o) => o.id === paymentStatus);
  const activeFilterCount =
    (selectedPartnerId !== 'ALL' ? 1 : 0) +
    (paymentStatus !== 'ALL' ? 1 : 0) +
    (onlyMyActions ? 1 : 0);

  const buttonSummaryLabel = (() => {
    if (onlyMyActions) return 'Cần xử lý';
    if (selectedPartnerId !== 'ALL' && paymentStatus !== 'ALL') {
      return `${activePartner?.label.replace(/\s*\(\d+\)$/, '') || 'Đối tác'} · ${
        paymentStatus === 'PAID' ? 'Đã TT' : 'Chưa TT'
      }`;
    }
    if (selectedPartnerId !== 'ALL') {
      return activePartner?.label.replace(/\s*\(\d+\)$/, '') || 'Đối tác';
    }
    if (paymentStatus !== 'ALL') {
      return activePayment?.label || 'Trạng thái';
    }
    return 'Tất cả';
  })();

  const handleResetAll = () => {
    onSelectPartnerId('ALL');
    onSelectPaymentStatus('ALL');
    onToggleOnlyMyActions?.(false);
  };

  return (
    <div
      data-testid={`${testIdPrefix}-bar`}
      className="px-3 sm:px-4 py-2.5 border-b border-slate-200 bg-slate-50/90 flex items-center gap-2"
    >
      {/* Left: Quick Search Input */}
      <div className="relative flex-1 min-w-0">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          data-testid={searchTestId}
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full pl-9 pr-8 py-1.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-none text-xs text-slate-800 placeholder:text-slate-400 shadow-xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="Xóa tìm kiếm"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Right: Excel-Style Dropdown Filter Button */}
      <div className="relative shrink-0" ref={dropdownRef}>
        <button
          type="button"
          data-testid={`${testIdPrefix}-dropdown-btn`}
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 h-[34px] px-3 rounded-xl border text-xs font-bold cursor-pointer whitespace-nowrap transition-colors shadow-xs ${
            activeFilterCount > 0
              ? 'bg-blue-600 border-blue-700 text-white hover:bg-blue-700'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Filter className="w-3.5 h-3.5 shrink-0" />
          <span className="max-w-[130px] sm:max-w-[200px] truncate">
            Lọc: {buttonSummaryLabel}
          </span>
          {myActionsCount > 0 && activeFilterCount === 0 && (
            <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {open && (
          <div
            data-testid={`${testIdPrefix}-dropdown-menu`}
            className="absolute right-0 mt-1.5 w-72 sm:w-80 rounded-2xl bg-white border border-slate-300 shadow-2xl z-40 overflow-hidden"
          >
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
                Bộ lọc danh sách
              </span>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Đặt lại</span>
                </button>
              )}
            </div>

            <div className="p-3 space-y-3 max-h-[65vh] overflow-y-auto text-xs">
              {/* Optional Personal Action Filter */}
              {onToggleOnlyMyActions && myActionsCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !onlyMyActions;
                    onToggleOnlyMyActions(next);
                    if (next) {
                      onSelectPartnerId('ALL');
                    }
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border font-bold cursor-pointer transition-colors ${
                    onlyMyActions
                      ? 'bg-rose-600 border-rose-700 text-white'
                      : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        onlyMyActions ? 'bg-white' : 'bg-rose-600'
                      }`}
                    />
                    <span>Hồ sơ cần tôi xử lý ({myActionsCount})</span>
                  </span>
                  {onlyMyActions && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              )}

              {/* Section 1: Loại đối tác */}
              <div className="space-y-1">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 px-1">
                  Loại đối tác / Nhóm
                </p>
                <div className="space-y-1">
                  {partnerOptions.map((opt) => {
                    const active = !onlyMyActions && selectedPartnerId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`${testIdPrefix}-opt-${opt.id}`}
                        onClick={() => {
                          onToggleOnlyMyActions?.(false);
                          onSelectPartnerId(opt.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left font-semibold cursor-pointer transition-colors ${
                          active
                            ? 'bg-blue-50 text-blue-800 font-extrabold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <span className="truncate">{opt.label}</span>
                          {opt.hasRedDot && (
                            <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          {typeof opt.count === 'number' && (
                            <span className="font-mono-tabular text-[10px] text-slate-400">
                              ({opt.count})
                            </span>
                          )}
                          {active && <Check className="w-3.5 h-3.5 text-blue-600" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section 2: Tình trạng thanh toán */}
              <div className="space-y-1 pt-2 border-t border-slate-200">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 px-1">
                  Tình trạng thanh toán
                </p>
                <div className="space-y-1">
                  {PAYMENT_STATUS_OPTIONS.map((st) => {
                    const active = paymentStatus === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        data-testid={`${testIdPrefix}-status-${st.id}`}
                        onClick={() => {
                          onSelectPaymentStatus(st.id);
                          setOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left font-semibold cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-50 text-emerald-800 font-extrabold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span>{st.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
