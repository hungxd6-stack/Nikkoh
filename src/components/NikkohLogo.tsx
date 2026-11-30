import React from 'react';

interface NikkohLogoProps {
  variant?: 'dark' | 'light';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  layout?: 'stacked' | 'inline';
  customLogoUrl?: string;
}

/**
 * Logo chính thức CÔNG TY CỔ PHẦN XÂY DỰNG & THƯƠNG MẠI NIKKOH:
 * Khối tòa nhà góc nhọn màu xanh Navy (#0D224D / #183B7A) kết hợp chữ NIKKOH màu đỏ đô (#8E1B22) bên dưới.
 * Có thể ghi đè bằng URL logo chính thức đã tải lên Supabase Storage `nikkoh_files`.
 */
export const NikkohLogo: React.FC<NikkohLogoProps> = ({
  variant = 'dark',
  size = 'md',
  layout = 'stacked',
  customLogoUrl,
}) => {
  const isLightContainer = variant === 'light';

  const markDims =
    size === 'xs'
      ? { w: 28, h: 24 }
      : size === 'sm'
      ? { w: 38, h: 30 }
      : size === 'lg'
      ? { w: 68, h: 52 }
      : { w: 48, h: 38 };

  const textSizeClass =
    size === 'xs'
      ? 'text-[10px] tracking-[0.18em]'
      : size === 'sm'
      ? 'text-[11px] tracking-[0.2em]'
      : size === 'lg'
      ? 'text-lg tracking-[0.24em]'
      : 'text-xs tracking-[0.22em]';

  const wrapperClass = isLightContainer
    ? 'inline-flex flex-col items-center justify-center bg-white rounded-lg px-2.5 py-1.5 shadow-sm border border-slate-200/80 select-none shrink-0'
    : 'inline-flex flex-col items-center justify-center select-none shrink-0';

  if (customLogoUrl) {
    const imgHeightClass =
      size === 'xs'
        ? 'h-6 max-w-[90px]'
        : size === 'sm'
        ? 'h-8 max-w-[110px]'
        : size === 'lg'
        ? 'h-14 max-w-[180px]'
        : 'h-10 max-w-[140px]';
    return (
      <span
        className={
          isLightContainer
            ? 'inline-flex items-center justify-center bg-white rounded-lg px-2.5 py-1 shadow-sm border border-slate-200/80 select-none shrink-0'
            : 'inline-flex items-center justify-center select-none shrink-0'
        }
        aria-label="Logo Công ty Cổ phần Xây dựng & Thương mại NIKKOH"
      >
        <img
          src={customLogoUrl}
          alt="NIKKOH Logo"
          referrerPolicy="no-referrer"
          className={`${imgHeightClass} w-auto object-contain`}
        />
      </span>
    );
  }

  if (layout === 'inline') {
    return (
      <span
        className={
          isLightContainer
            ? 'inline-flex items-center gap-2 bg-white rounded-lg px-2.5 py-1 shadow-sm border border-slate-200/80 select-none shrink-0'
            : 'inline-flex items-center gap-2 select-none shrink-0'
        }
      >
        <svg
          width={markDims.w}
          height={markDims.h}
          viewBox="0 0 80 62"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Left sharp angled tower facade */}
          <polygon points="40,4 14,18 14,56 40,56" fill="#0D224D" />
          {/* Right lighter navy perspective facade */}
          <polygon points="40,4 66,20 66,56 40,56" fill="#1D4080" />
          {/* Sharp architectural ridge highlight */}
          <line x1="40" y1="4" x2="40" y2="56" stroke="#FFFFFF" strokeWidth="1.5" />
          {/* Structural window/floor lines */}
          <line x1="19" y1="26" x2="36" y2="20" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.85" />
          <line x1="19" y1="35" x2="36" y2="30" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.85" />
          <line x1="19" y1="44" x2="36" y2="40" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.85" />
          <line x1="44" y1="21" x2="61" y2="27" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.7" />
          <line x1="44" y1="31" x2="61" y2="36" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.7" />
          <line x1="44" y1="41" x2="61" y2="45" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.7" />
          {/* Base ground line */}
          <rect x="8" y="55" width="64" height="3" fill="#0D224D" />
        </svg>
        <span
          className={`font-extrabold leading-none ${textSizeClass}`}
          style={{ color: '#8E1B22' }}
        >
          NIKKOH
        </span>
      </span>
    );
  }

  return (
    <span className={wrapperClass} aria-label="Logo Công ty Cổ phần Xây dựng & Thương mại NIKKOH">
      <svg
        width={markDims.w}
        height={markDims.h}
        viewBox="0 0 80 60"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Sharp-angled navy architectural building mark */}
        <polygon points="40,3 14,17 14,53 40,53" fill="#0D224D" />
        <polygon points="40,3 66,19 66,53 40,53" fill="#1D4080" />
        <polygon points="40,3 28,10 40,53" fill="#091838" opacity="0.45" />
        <line x1="40" y1="3" x2="40" y2="53" stroke="#FFFFFF" strokeWidth="1.6" />
        {/* Architectural floor louvers */}
        <line x1="19" y1="24" x2="36" y2="18" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.9" />
        <line x1="19" y1="33" x2="36" y2="28" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.9" />
        <line x1="19" y1="42" x2="36" y2="38" stroke="#FFFFFF" strokeWidth="1.8" strokeOpacity="0.9" />
        <line x1="44" y1="19" x2="61" y2="25" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.75" />
        <line x1="44" y1="29" x2="61" y2="34" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.75" />
        <line x1="44" y1="39" x2="61" y2="43" stroke="#FFFFFF" strokeWidth="1.6" strokeOpacity="0.75" />
        <rect x="8" y="52" width="64" height="3" fill="#0D224D" />
      </svg>
      <span
        className={`mt-0.5 font-extrabold leading-none ${textSizeClass}`}
        style={{ color: '#8E1B22' }}
      >
        NIKKOH
      </span>
    </span>
  );
};
