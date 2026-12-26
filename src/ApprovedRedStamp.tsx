import React, { useId } from 'react';
import { formatStampDateVN } from '../utils/contractTrackChanges';

interface ApprovedRedStampProps {
  /** ISO date (YYYY-MM-DD hoặc timestamp) ngày Giám đốc phê duyệt */
  approvedDate?: string;
  /** 'sm' cho badge/ô nhỏ, 'md' cho khung chữ ký A4 PO & ĐNTT */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Con dấu đỏ mực dấu "APPROVED" (khung chữ nhật bo góc viền kép, chữ in hoa đậm màu #DC2626,
 * xoay nghiêng -8deg, hiệu ứng mực dấu hơi nhám tự nhiên, nền trong suốt đè nhẹ lên khung chữ ký Giám đốc).
 * CHỈ sử dụng cho Đơn đặt hàng (PO) và Phiếu Đề nghị Thanh toán (ĐNTT).
 */
export const ApprovedRedStamp: React.FC<ApprovedRedStampProps> = ({
  approvedDate,
  size = 'md',
  className = '',
}) => {
  const filterId = useId().replace(/:/g, '');
  const dateDisplay = formatStampDateVN(approvedDate);

  const dims =
    size === 'sm'
      ? { width: 108, height: 42, fontSize: 16, dateSize: 7.5, letterSpacing: 1.6 }
      : { width: 146, height: 54, fontSize: 21, dateSize: 8.8, letterSpacing: 2.2 };

  return (
    <span
      data-testid="approved-red-stamp"
      aria-label={dateDisplay ? `APPROVED ngày ${dateDisplay}` : 'APPROVED'}
      className={`inline-block select-none pointer-events-none bg-transparent [print-color-adjust:exact] [-webkit-print-color-adjust:exact] ${className}`}
      style={{
        transform: 'rotate(-8deg)',
        mixBlendMode: 'multiply',
      }}
    >
      <svg
        width={dims.width}
        height={dims.height}
        viewBox="0 0 180 68"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible"
      >
        <defs>
          <filter id={`ink-rough-${filterId}`} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.65"
              numOctaves="2"
              seed="7"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="1.15"
              xChannelSelector="R"
              yChannelSelector="G"
              result="roughened"
            />
          </filter>
        </defs>
        <g filter={`url(#ink-rough-${filterId})`} opacity="0.92">
          {/* Outer rounded rectangle border */}
          <rect
            x="3"
            y="3"
            width="174"
            height="62"
            rx="8"
            ry="8"
            stroke="#DC2626"
            strokeWidth="3.6"
            fill="none"
          />
          {/* Inner rounded rectangle border (double-border stamp) */}
          <rect
            x="8.5"
            y="8.5"
            width="163"
            height="51"
            rx="5"
            ry="5"
            stroke="#DC2626"
            strokeWidth="1.4"
            fill="none"
          />
          {/* Bold uppercase APPROVED text */}
          <text
            x="90"
            y={dateDisplay ? '39' : '43'}
            textAnchor="middle"
            fill="#DC2626"
            fontFamily="Arial Black, Impact, 'Helvetica Neue', Arial, sans-serif"
            fontWeight="900"
            fontSize={dims.fontSize === 16 ? '25' : '26.5'}
            letterSpacing={dims.letterSpacing}
          >
            APPROVED
          </text>
          {dateDisplay && (
            <text
              x="90"
              y="53"
              textAnchor="middle"
              fill="#DC2626"
              fontFamily="'Courier New', Consolas, monospace"
              fontWeight="700"
              fontSize="9.5"
              letterSpacing="0.8"
            >
              {dateDisplay}
            </text>
          )}
        </g>
      </svg>
    </span>
  );
};
