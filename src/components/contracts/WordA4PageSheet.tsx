import React from 'react';

interface WordA4PageDividerProps {
  pageNumber: number;
  subtitle?: string;
  isHardBreak?: boolean;
}

/**
 * Thanh phân trang giữa các tờ giấy A4 trên màn hình (Microsoft Word Print Layout View).
 * Ẩn hoàn toàn khi in PDF (.no-print) và bị bỏ qua khi xuất Word (.docx).
 */
export const WordA4PageDivider: React.FC<WordA4PageDividerProps> = ({
  pageNumber,
  subtitle,
  isHardBreak = false,
}) => (
  <div
    contentEditable={false}
    className="no-print select-none w-[210mm] max-w-full mx-auto flex items-center gap-3 mb-2.5 mt-1 px-1"
  >
    <div
      className={`flex-1 border-t ${
        isHardBreak ? 'border-dashed border-slate-400' : 'border-slate-300'
      }`}
    />
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-white/95 border border-slate-300 text-[11px] font-sans font-semibold text-slate-600 shadow-2xs tracking-tight">
      <span className="font-bold text-slate-800">Trang {pageNumber}</span>
      {subtitle && (
        <>
          <span className="text-slate-300">·</span>
          <span className="text-slate-600">{subtitle}</span>
        </>
      )}
    </span>
    <div
      className={`flex-1 border-t ${
        isHardBreak ? 'border-dashed border-slate-400' : 'border-slate-300'
      }`}
    />
  </div>
);

interface WordA4SheetProps {
  pageNumber: number;
  subtitle?: string;
  /** Ngắt trang cứng khi In PDF & Xuất Word (.docx) — bật sau các khối chữ ký / đầu Phụ lục / Biên bản */
  hardPageBreakBefore?: boolean;
  hardPageBreakAfter?: boolean;
  /** Cho phép tùy chỉnh class nội dung bên trong tờ A4 (font, spacing...) */
  className?: string;
  dataTestId?: string;
  children: React.ReactNode;
}

/**
 * Một tờ giấy A4 độc lập theo chuẩn Microsoft Word Print Layout View:
 * - Trên màn hình: tờ giấy trắng riêng biệt w-[210mm] min-h-[297mm] shadow-lg mx-auto mb-6 trên nền xám nhạt
 * - Khi In PDF / Xuất Word: loại bỏ bóng, khung xám và khoảng đệm ngoài, giữ nguyên lệnh ngắt trang cứng.
 */
export const WordA4Sheet: React.FC<WordA4SheetProps> = ({
  pageNumber,
  subtitle,
  hardPageBreakBefore = false,
  hardPageBreakAfter = false,
  className = '',
  dataTestId,
  children,
}) => {
  const breakClasses = [
    hardPageBreakBefore && hardPageBreakAfter
      ? 'nikkoh-print-page-break-both break-before-page break-after-page'
      : hardPageBreakBefore
      ? 'nikkoh-print-page-break-before break-before-page'
      : hardPageBreakAfter
      ? 'break-after-page'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const pageLabel = subtitle ? `Trang ${pageNumber} · ${subtitle}` : `Trang ${pageNumber}`;

  return (
    <>
      <WordA4PageDivider
        pageNumber={pageNumber}
        subtitle={subtitle}
        isHardBreak={hardPageBreakBefore}
      />
      <section
        data-testid={dataTestId}
        data-page-number={pageNumber}
        data-page-label={pageLabel}
        className={`word-a4-sheet relative w-[210mm] max-w-full min-h-[297mm] bg-white shadow-lg border border-slate-300/90 mx-auto mb-6 px-7 py-8 sm:px-[18mm] sm:py-[16mm] print:w-auto print:max-w-none print:min-h-0 print:shadow-none print:border-0 print:mx-0 print:mb-0 print:p-0 ${breakClasses} ${className}`}
      >
        {children}
      </section>
    </>
  );
};
