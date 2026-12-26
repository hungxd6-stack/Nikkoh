import React from 'react';
import { formatStampDateVN } from '../utils/contractTrackChanges';

interface PaidRedStampProps {
  /** ISO date (YYYY-MM-DD) hoặc DD/MM/YYYY ngày Kế toán xác nhận thanh toán */
  paidDate?: string;
  /** Số chứng từ / UNC tùy chọn */
  voucherNumber?: string;
  /** 'sm' cho từng dòng đợt thanh toán trên PO, 'lg' cho tờ A4 Phiếu ĐNTT */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Con dấu đỏ chuẩn kế toán Việt Nam "ĐÃ THANH TOÁN" (font Times New Roman, viền chữ nhật đỏ, in đậm)
 * Hiển thị cả trên màn hình xem trước lẫn bản In / Xuất PDF (`print-color-adjust: exact`).
 */
export const PaidRedStamp: React.FC<PaidRedStampProps> = ({
  paidDate,
  voucherNumber,
  size = 'md',
  className = '',
}) => {
  const dateDisplay = formatStampDateVN(paidDate);

  const boxSizeClasses =
    size === 'sm'
      ? 'border-[1.8px] px-2.5 py-0.5 text-[10px] tracking-[0.08em]'
      : size === 'lg'
      ? 'border-[2.5px] px-5 py-1.5 text-[15px] tracking-[0.12em]'
      : 'border-2 px-3.5 py-1 text-[12px] tracking-[0.1em]';

  const metaSizeClasses =
    size === 'sm'
      ? 'text-[8.5px] mt-0.5'
      : size === 'lg'
      ? 'text-[10.5px] mt-1'
      : 'text-[9.5px] mt-0.5';

  return (
    <span
      data-testid="paid-red-stamp"
      className={`inline-flex flex-col items-center justify-center select-none text-[#C81E1E] [print-color-adjust:exact] [-webkit-print-color-adjust:exact] ${className}`}
      style={{ fontFamily: '"Times New Roman", Times, serif' }}
    >
      <span
        className={`inline-block rounded-[2px] border-[#C81E1E] bg-white/90 font-bold uppercase leading-tight whitespace-nowrap shadow-[inset_0_0_0_1px_rgba(200,30,30,0.22)] ${boxSizeClasses}`}
      >
        ĐÃ THANH TOÁN
      </span>
      {(dateDisplay || voucherNumber) && (
        <span
          className={`font-semibold leading-tight text-[#B91C1C] whitespace-nowrap ${metaSizeClasses}`}
        >
          {dateDisplay ? `Ngày: ${dateDisplay}` : ''}
          {dateDisplay && voucherNumber ? ' · ' : ''}
          {voucherNumber ? `UNC: ${voucherNumber}` : ''}
        </span>
      )}
    </span>
  );
};
