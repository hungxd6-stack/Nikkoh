import React from 'react';

export interface NikkohLogoProps {
  variant?: 'dark' | 'light';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  layout?: 'stacked' | 'inline';
  customLogoUrl?: string;
}

/**
 * Pure inline SVG mark for Công ty Cổ phần Xây dựng & Thương mại NIKKOH:
 * - Khối biểu tượng tòa tháp chữ N 3D màu xanh tím than đậm (#2C334A)
 * - 4 thanh ngang kiến trúc bên cánh trái + nét chữ N 3D góc cạnh bên cánh phải
 * - Khối đế tam giác màu xám (#767A89) ở đáy
 * - Dòng chữ NIKKOH in hoa nét rộng vuông vức màu đỏ đô đậm (#8B2626)
 * Safe for both Tailwind UI AND html2canvas PDF capture (zero oklch CSS dependencies).
 */
export const NikkohTowerSvg: React.FC<{ width: number; height: number }> = ({ width, height }) => (
  <svg
    width={width}
    height={height}
    viewBox="0 0 200 154"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    style={{ display: 'block', flexShrink: 0 }}
  >
    {/* Main 3D architectural tower silhouette (#2C334A) */}
    <polygon points="100,4 61,39 22,144 100,120 178,144 139,39" fill="#2C334A" />
    {/* Left wing white horizontal architectural perspective bands (4 tiers) */}
    <polygon points="97,13 65,42 59,57 97,31" fill="#FFFFFF" />
    <polygon points="97,41 56,65 50,84 97,62" fill="#FFFFFF" />
    <polygon points="97,72 47,92 40,113 97,94" fill="#FFFFFF" />
    <polygon points="97,102 37,120 30,137 97,116" fill="#FFFFFF" />
    {/* Right wing crisp 3D negative-space 'N' */}
    <polygon
      points="103,13 103,116 121,122 116,60 151,132 170,138 136,42 126,34 135,83 111,19"
      fill="#FFFFFF"
    />
    {/* Grey triangular base (#767A89) */}
    <polygon points="24,148 100,126 176,148" fill="#767A89" />
  </svg>
);

/**
 * Pure inline-styled stacked logo block safe for html2canvas PDF templates (zero Tailwind classes).
 */
export const NikkohPrintableLogo: React.FC<{
  width?: number;
  customLogoUrl?: string;
}> = ({ width = 88, customLogoUrl }) => {
  if (customLogoUrl) {
    return (
      <img
        src={customLogoUrl}
        alt="NIKKOH Logo"
        crossOrigin="anonymous"
        referrerPolicy="no-referrer"
        style={{
          height: `${Math.round(width * 0.72)}px`,
          maxWidth: `${Math.round(width * 1.8)}px`,
          objectFit: 'contain',
          display: 'block',
        }}
      />
    );
  }
  const towerH = Math.round(width * 0.77);
  const fontSize = Math.max(10, Math.round(width * 0.19));
  return (
    <div
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#ffffff',
        padding: '2px 4px',
      }}
    >
      <NikkohTowerSvg width={width} height={towerH} />
      <div
        style={{
          marginTop: '3px',
          fontFamily: 'Georgia, "Times New Roman", serif',
          fontWeight: 900,
          fontSize: `${fontSize}px`,
          lineHeight: 1,
          letterSpacing: `${Math.max(1.5, width * 0.03)}px`,
          color: '#8B2626',
          transform: 'scaleX(1.12)',
          transformOrigin: 'center',
        }}
      >
        NIKKOH
      </div>
    </div>
  );
};

export const NikkohLogo: React.FC<NikkohLogoProps> = ({
  variant = 'dark',
  size = 'md',
  layout = 'stacked',
  customLogoUrl,
}) => {
  const isLightContainer = variant === 'light';

  const markDims =
    size === 'xs'
      ? { w: 30, h: 23 }
      : size === 'sm'
      ? { w: 46, h: 35 }
      : size === 'lg'
      ? { w: 84, h: 65 }
      : { w: 58, h: 45 };

  const textSizePx =
    size === 'xs'
      ? '10px'
      : size === 'sm'
      ? '12px'
      : size === 'lg'
      ? '21px'
      : '14px';

  const letterSpacing =
    size === 'xs'
      ? '0.16em'
      : size === 'sm'
      ? '0.2em'
      : size === 'lg'
      ? '0.22em'
      : '0.2em';

  if (customLogoUrl) {
    const imgHeightClass =
      size === 'xs'
        ? 'h-6 max-w-[96px]'
        : size === 'sm'
        ? 'h-9 max-w-[120px]'
        : size === 'lg'
        ? 'h-16 max-w-[200px]'
        : 'h-11 max-w-[150px]';
    return (
      <span
        className={
          isLightContainer
            ? 'inline-flex items-center justify-center bg-white rounded-xl px-3 py-1.5 shadow-sm border border-slate-200/90 select-none shrink-0'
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
            ? 'inline-flex items-center gap-2 bg-white rounded-xl px-2.5 py-1.5 shadow-sm border border-slate-200/90 select-none shrink-0'
            : 'inline-flex items-center gap-2 select-none shrink-0'
        }
        aria-label="Logo Công ty Cổ phần Xây dựng & Thương mại NIKKOH"
      >
        <NikkohTowerSvg width={markDims.w} height={markDims.h} />
        <span
          style={{
            color: '#8B2626',
            fontFamily: 'Georgia, "Times New Roman", serif',
            fontWeight: 900,
            fontSize: textSizePx,
            letterSpacing,
            lineHeight: 1,
          }}
        >
          NIKKOH
        </span>
      </span>
    );
  }

  return (
    <span
      className={
        isLightContainer
          ? 'inline-flex flex-col items-center justify-center bg-white rounded-xl px-3.5 py-2.5 shadow-sm border border-slate-200/90 select-none shrink-0'
          : 'inline-flex flex-col items-center justify-center select-none shrink-0'
      }
      aria-label="Logo Công ty Cổ phần Xây dựng & Thương mại NIKKOH"
    >
      <NikkohTowerSvg width={markDims.w} height={markDims.h} />
      <span
        style={{
          marginTop: size === 'lg' ? '5px' : '2px',
          color: '#8B2626',
          fontFamily: 'Georgia, "Times New Roman", serif',
          fontWeight: 900,
          fontSize: textSizePx,
          letterSpacing,
          lineHeight: 1,
          transform: 'scaleX(1.08)',
          display: 'inline-block',
        }}
      >
        NIKKOH
      </span>
    </span>
  );
};
