import React from 'react';
import { Check } from 'lucide-react';
import { MaterialApprovalDecision } from '../types/nikkoh';
import { formatDateVN } from '../utils/formatters';

interface MaterialApprovedStampProps {
  approvedDate?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Con dấu đỏ "APPROVED" chuyên dụng cho Trình duyệt Vật liệu / Mẫu:
 * khung chữ nhật viền kép màu đỏ #DC2626, chữ APPROVED in hoa đậm nét,
 * xoay nghiêng -6deg, nền trong suốt, sắc nét khi xuất PDF / in ấn A4 ngang.
 */
export const MaterialApprovedStamp: React.FC<MaterialApprovedStampProps> = ({
  approvedDate,
  compact = false,
  className = '',
}) => {
  const dateText = approvedDate ? formatDateVN(approvedDate) : '';
  return (
    <span
      data-testid="material-approved-stamp"
      aria-label={dateText ? `APPROVED ${dateText}` : 'APPROVED'}
      className={`inline-flex flex-col items-center justify-center select-none bg-transparent border-2 border-[#DC2626] rounded-[4px] p-[2px] [print-color-adjust:exact] [-webkit-print-color-adjust:exact] ${className}`}
      style={{
        transform: 'rotate(-6deg)',
      }}
    >
      <span
        className={`flex flex-col items-center justify-center border border-[#DC2626] rounded-[2px] bg-transparent text-[#DC2626] leading-none ${
          compact ? 'px-2 py-0.5' : 'px-2.5 py-1'
        }`}
      >
        <span
          className={`font-black uppercase tracking-[0.14em] ${
            compact ? 'text-[10px]' : 'text-[12px]'
          }`}
          style={{ fontFamily: "Arial Black, Impact, 'Helvetica Neue', Arial, sans-serif" }}
        >
          APPROVED
        </span>
        {dateText && dateText !== '—' && (
          <span className="font-mono-tabular font-bold text-[8px] tracking-wider mt-0.5 text-[#DC2626]">
            {dateText}
          </span>
        )}
      </span>
    </span>
  );
};

interface MaterialApprovalCellProps {
  itemId: string;
  itemCode: string;
  decision?: MaterialApprovalDecision;
  approvedByName?: string;
  approvedDate?: string;
  canEdit?: boolean;
  compact?: boolean;
  printMode?: boolean;
  onChangeDecision?: (next: MaterialApprovalDecision | undefined) => void;
}

const OPTIONS: {
  value: MaterialApprovalDecision;
  label: string;
  checkedBoxClass: string;
  checkedTextClass: string;
  hoverClass: string;
}[] = [
  {
    value: 'YES',
    label: 'YES',
    checkedBoxClass: 'bg-emerald-600 border-emerald-700 text-white',
    checkedTextClass: 'text-emerald-800 font-extrabold',
    hoverClass: 'hover:bg-emerald-50',
  },
  {
    value: 'NO',
    label: 'NO',
    checkedBoxClass: 'bg-red-600 border-red-700 text-white',
    checkedTextClass: 'text-red-700 font-extrabold',
    hoverClass: 'hover:bg-red-50',
  },
  {
    value: 'RE-SUBMIT',
    label: 'RE-SUBMIT',
    checkedBoxClass: 'bg-amber-600 border-amber-700 text-white',
    checkedTextClass: 'text-amber-800 font-extrabold',
    hoverClass: 'hover:bg-amber-50',
  },
];

export const MaterialApprovalCell: React.FC<MaterialApprovalCellProps> = ({
  itemId,
  itemCode,
  decision,
  approvedByName,
  approvedDate,
  canEdit = false,
  compact = false,
  printMode = false,
  onChangeDecision,
}) => {
  const handleSelect = (opt: MaterialApprovalDecision) => {
    if (!canEdit || !onChangeDecision) return;
    // Cho phép bấm lại vào ô đang chọn để bỏ chọn nếu lỡ bấm nhầm, hoặc chuyển trực tiếp giữa 3 trạng thái
    const next = decision === opt ? undefined : opt;
    onChangeDecision(next);
  };

  return (
    <div
      data-testid={`approval-cell-${itemId}`}
      className={`relative flex flex-col ${compact || printMode ? 'gap-1' : 'gap-1.5'} ${
        printMode ? 'min-w-[118px]' : 'min-w-[142px]'
      }`}
    >
      <div className={`flex flex-col ${compact || printMode ? 'gap-0.5' : 'gap-1'}`}>
        {OPTIONS.map((opt) => {
          const isChecked = decision === opt.value;
          const box = (
            <span
              className={`inline-flex items-center justify-center shrink-0 rounded-[3px] border [print-color-adjust:exact] [-webkit-print-color-adjust:exact] ${
                printMode ? 'w-3.5 h-3.5' : 'w-4 h-4'
              } ${
                isChecked
                  ? opt.checkedBoxClass
                  : 'bg-white border-slate-400 text-transparent'
              }`}
            >
              {isChecked && <Check className={printMode ? 'w-2.5 h-2.5 stroke-[3]' : 'w-3 h-3 stroke-[3]'} />}
            </span>
          );

          if (canEdit && !printMode) {
            return (
              <button
                key={opt.value}
                type="button"
                role="checkbox"
                aria-checked={isChecked}
                aria-label={`${itemCode} — ${opt.label}`}
                data-testid={`approval-opt-${itemId}-${opt.value}`}
                onClick={() => handleSelect(opt.value)}
                className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-left transition-colors cursor-pointer ${
                  isChecked
                    ? `${opt.checkedTextClass} bg-slate-50/90`
                    : `text-slate-700 font-semibold ${opt.hoverClass}`
                } ${compact ? 'text-[10.5px]' : 'text-[11px]'}`}
              >
                {box}
                <span className="tracking-wide">{opt.label}</span>
              </button>
            );
          }

          return (
            <div
              key={opt.value}
              data-testid={`approval-static-${itemId}-${opt.value}`}
              data-checked={isChecked ? 'true' : 'false'}
              className={`inline-flex items-center gap-1.5 ${
                isChecked ? opt.checkedTextClass : 'text-slate-600 font-medium'
              } ${printMode ? 'text-[10px]' : 'text-[11px]'}`}
            >
              {box}
              <span className="tracking-wide">{opt.label}</span>
            </div>
          );
        })}
      </div>

      {decision === 'YES' && (
        <div className={`${printMode ? 'pt-1' : 'pt-1.5'} flex justify-start`}>
          <MaterialApprovedStamp approvedDate={approvedDate} compact={compact || printMode} />
        </div>
      )}

      {!printMode && approvedByName && decision && (
        <p className="text-[10px] text-slate-500 leading-tight truncate" title={approvedByName}>
          {approvedByName}
          {approvedDate ? ` · ${formatDateVN(approvedDate)}` : ''}
        </p>
      )}
    </div>
  );
};
