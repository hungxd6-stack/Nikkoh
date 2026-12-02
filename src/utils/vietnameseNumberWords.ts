const DIGITS = [
  'không',
  'một',
  'hai',
  'ba',
  'bốn',
  'năm',
  'sáu',
  'bảy',
  'tám',
  'chín',
];

const SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readThreeDigits(num: number, isHighestGroup: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const units = num % 10;

  const parts: string[] = [];

  if (!isHighestGroup || hundreds > 0) {
    parts.push(`${DIGITS[hundreds]} trăm`);
  }

  if (tens > 1) {
    parts.push(`${DIGITS[tens]} mươi`);
    if (units === 1) {
      parts.push('mốt');
    } else if (units === 4) {
      parts.push('tư');
    } else if (units === 5) {
      parts.push('lăm');
    } else if (units > 0) {
      parts.push(DIGITS[units]);
    }
  } else if (tens === 1) {
    parts.push('mười');
    if (units === 5) {
      parts.push('lăm');
    } else if (units > 0) {
      parts.push(DIGITS[units]);
    }
  } else if (units > 0) {
    if (!isHighestGroup || hundreds > 0) {
      parts.push('linh');
    }
    parts.push(DIGITS[units]);
  }

  return parts.join(' ').trim();
}

/**
 * Chuyển số tiền VNĐ sang chữ tiếng Việt chuẩn kế toán / hợp đồng Nikkoh.
 * VD: 132825000 -> "Một trăm ba mươi hai triệu tám trăm hai mươi lăm nghìn đồng chẵn"
 */
export function numberToVietnameseWords(amount: number, suffix = 'đồng chẵn'): string {
  if (!Number.isFinite(amount)) {
    return `Không ${suffix}`;
  }

  const rounded = Math.round(amount);
  if (rounded === 0) {
    return `Không ${suffix}`;
  }

  const isNegative = rounded < 0;
  let remaining = Math.abs(rounded);

  const groups: number[] = [];
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const groupVal = groups[i];
    if (groupVal === 0) continue;
    const isHighest = i === groups.length - 1;
    const groupWords = readThreeDigits(groupVal, isHighest);
    const scale = SCALES[i] ?? '';
    parts.push(scale ? `${groupWords} ${scale}` : groupWords);
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${isNegative ? 'Âm ' : ''}${capitalized}${suffix ? ` ${suffix}` : ''}`;
}
