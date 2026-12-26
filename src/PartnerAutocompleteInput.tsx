import React, { useMemo, useRef, useState } from 'react';
import { Building2, HardHat, Package, Search, UserCheck } from 'lucide-react';
import type { DirectoryPartner, DirectoryPartnerGroup } from '../types/nikkoh';
import { DIRECTORY_GROUP_META, searchDirectoryPartners } from '../utils/partnerDirectory';

interface PartnerAutocompleteInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSelectPartner: (partner: DirectoryPartner) => void;
  partners: DirectoryPartner[];
  filterGroup?: DirectoryPartnerGroup | 'ALL';
  placeholder?: string;
  className?: string;
  inputId?: string;
  required?: boolean;
  disabled?: boolean;
}

export const PartnerAutocompleteInput: React.FC<PartnerAutocompleteInputProps> = ({
  value,
  onChange,
  onSelectPartner,
  partners,
  filterGroup = 'ALL',
  placeholder,
  className = '',
  inputId,
  required,
  disabled,
}) => {
  const [open, setOpen] = useState(false);
  const blurTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const suggestions = useMemo(() => {
    if (!partners || partners.length === 0) return [];
    const matched = searchDirectoryPartners(partners, value, filterGroup);
    return matched.slice(0, 8);
  }, [partners, value, filterGroup]);

  const handleFocus = () => {
    if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
    if (partners.length > 0) setOpen(true);
  };

  const handleBlur = () => {
    blurTimeoutRef.current = setTimeout(() => setOpen(false), 160);
  };

  const renderGroupIcon = (group: DirectoryPartnerGroup) => {
    if (group === 'LABOR') return <HardHat className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
    if (group === 'SUPPLIER') return <Package className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
    return <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />;
  };

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={inputId}
          type="text"
          value={value}
          required={required}
          disabled={disabled}
          autoComplete="off"
          onFocus={handleFocus}
          onBlur={handleBlur}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open && partners.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          className={className}
        />
        {partners.length > 0 && !disabled && (
          <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
        )}
      </div>

      {open && !disabled && suggestions.length > 0 && (
        <div
          role="listbox"
          className="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl divide-y divide-slate-100"
        >
          <div className="px-2.5 py-1.5 bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500 flex items-center justify-between">
            <span>Gợi ý từ Danh bạ Đối tác ({suggestions.length})</span>
            <span className="text-amber-700 normal-case font-medium">Chọn để tự động điền</span>
          </div>
          {suggestions.map((partner) => {
            const meta = DIRECTORY_GROUP_META[partner.group];
            const subInfo = [
              partner.code,
              partner.group === 'LABOR'
                ? partner.idCardNumber
                  ? `CCCD: ${partner.idCardNumber}`
                  : ''
                : partner.taxCode
                  ? `MST: ${partner.taxCode}`
                  : '',
              partner.phone,
              partner.bankAccountNumber ? `STK: ${partner.bankAccountNumber}` : '',
            ]
              .filter(Boolean)
              .join(' • ');

            return (
              <button
                key={partner.id}
                type="button"
                role="option"
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (blurTimeoutRef.current) clearTimeout(blurTimeoutRef.current);
                  onSelectPartner(partner);
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 hover:bg-amber-50/80 transition-colors flex items-start justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {renderGroupIcon(partner.group)}
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {partner.name}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${meta.badgeClass}`}
                    >
                      {meta.shortLabel}
                    </span>
                  </div>
                  {subInfo && (
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{subInfo}</p>
                  )}
                  {partner.specialty && (
                    <p className="text-[10px] text-slate-400 truncate">{partner.specialty}</p>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shrink-0 mt-0.5">
                  <UserCheck className="w-3 h-3" />
                  Điền
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
