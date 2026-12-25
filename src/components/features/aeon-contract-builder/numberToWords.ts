/**
 * Bộ tiện ích chuẩn hóa số thập phân Excel (fix lỗi IEEE-754 như 2.0199999999999996 -> 2.02)
 * và đọc số tiền thành chữ chuẩn Tiếng Việt & Tiếng Anh cho Hợp đồng AEON Mall.
 */

export function cleanExcelFloat(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    const rounded6 = Math.round((raw + Number.EPSILON) * 1_000_000) / 1_000_000;
    const rounded2 = Math.round((rounded6 + Number.EPSILON) * 100) / 100;
    if (Math.abs(rounded6 - rounded2) < 1e-5) {
      return rounded2;
    }
    return Math.round((rounded6 + Number.EPSILON) * 1000) / 1000;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    // Chuẩn hóa cả định dạng "1,234,567.89" và "1.234.567,89"
    const cleaned = trimmed.replace(/\s+/g, '').replace(/[₫đVNDvnd]/g, '');
    let normalized = cleaned;
    const hasDot = cleaned.includes('.');
    const hasComma = cleaned.includes(',');
    if (hasDot && hasComma) {
      if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
        normalized = cleaned.replace(/\./g, '').replace(/,/g, '.');
      } else {
        normalized = cleaned.replace(/,/g, '');
      }
    } else if (hasComma) {
      const parts = cleaned.split(',');
      if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
        normalized = cleaned.replace(/,/g, '');
      } else {
        normalized = cleaned.replace(/,/g, '.');
      }
    } else if (hasDot) {
      const parts = cleaned.split('.');
      if (parts.length > 2) {
        normalized = cleaned.replace(/\./g, '');
      } else if (parts[1] && parts[1].length === 3 && parts[0].length <= 3) {
        // Có thể là phân cách hàng nghìn (vd: 150.000)
        const asInt = Number(cleaned.replace(/\./g, ''));
        if (Number.isFinite(asInt) && asInt >= 1000) {
          normalized = cleaned.replace(/\./g, '');
        }
      }
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? cleanExcelFloat(parsed) : 0;
  }
  return 0;
}

export function formatQtyNumber(qty: number, lang: 'VN' | 'EN' = 'VN'): string {
  const clean = cleanExcelFloat(qty);
  if (Number.isInteger(clean)) {
    return clean.toLocaleString(lang === 'VN' ? 'vi-VN' : 'en-US');
  }
  const hasThirdDecimal = Math.abs(clean * 100 - Math.round(clean * 100)) > 1e-4;
  return clean.toLocaleString(lang === 'VN' ? 'vi-VN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: hasThirdDecimal ? 3 : 2,
  });
}

export function formatMoneyVnd(amount: number, lang: 'VN' | 'EN' = 'VN'): string {
  const rounded = Math.round(cleanExcelFloat(amount));
  return rounded.toLocaleString(lang === 'VN' ? 'vi-VN' : 'en-US');
}

const VN_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const VN_SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readThreeDigitsVn(num: number, showFullZeroHundred: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const ones = num % 10;
  const parts: string[] = [];

  if (hundreds > 0 || showFullZeroHundred) {
    parts.push(`${VN_DIGITS[hundreds]} trăm`);
  }

  if (tens > 1) {
    parts.push(`${VN_DIGITS[tens]} mươi`);
    if (ones === 1) {
      parts.push('mốt');
    } else if (ones === 4) {
      parts.push('tư');
    } else if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(VN_DIGITS[ones]);
    }
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(VN_DIGITS[ones]);
    }
  } else if (ones > 0) {
    if (hundreds > 0 || showFullZeroHundred) {
      parts.push('linh');
    }
    parts.push(VN_DIGITS[ones]);
  }

  return parts.join(' ').trim();
}

export function numberToVietnameseWords(rawAmount: number): string {
  const amount = Math.round(Math.abs(cleanExcelFloat(rawAmount)));
  if (amount === 0) return 'Không đồng';

  const groups: number[] = [];
  let remaining = amount;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const val = groups[i];
    if (val === 0) continue;
    const isMostSignificant = i === groups.length - 1;
    const text = readThreeDigitsVn(val, !isMostSignificant);
    if (text) {
      const scale = VN_SCALES[i] ?? '';
      parts.push(scale ? `${text} ${scale}` : text);
    }
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return 'Không đồng';
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${capitalized} đồng`;
}

const EN_ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const EN_TENS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];
const EN_SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function readThreeDigitsEn(num: number): string {
  const hundreds = Math.floor(num / 100);
  const rem = num % 100;
  const parts: string[] = [];

  if (hundreds > 0) {
    parts.push(`${EN_ONES[hundreds]} hundred`);
  }
  if (rem >= 20) {
    const ten = Math.floor(rem / 10);
    const one = rem % 10;
    parts.push(one > 0 ? `${EN_TENS[ten]}-${EN_ONES[one]}` : EN_TENS[ten]);
  } else if (rem > 0) {
    parts.push(EN_ONES[rem]);
  }
  return parts.join(' ').trim();
}

export function numberToEnglishWords(rawAmount: number): string {
  const amount = Math.round(Math.abs(cleanExcelFloat(rawAmount)));
  if (amount === 0) return 'Zero Vietnam Dong';

  const groups: number[] = [];
  let remaining = amount;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const val = groups[i];
    if (val === 0) continue;
    const text = readThreeDigitsEn(val);
    if (text) {
      const scale = EN_SCALES[i] ?? '';
      parts.push(scale ? `${text} ${scale}` : text);
    }
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (!joined) return 'Zero Vietnam Dong';
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${capitalized} Vietnam Dong`;
}
