export interface ExtractedCccdData {
  fullName: string;
  idNumber: string;
  dateOfBirth: string;
  permanentAddress: string;
  issueDate: string;
  issuePlace: string;
}

/**
 * Chuẩn hóa chuỗi ngày (dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd) về dd/mm/yyyy.
 * Trả về '' nếu không hợp lệ.
 */
export function normalizeCccdDateToVN(raw: string | undefined | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';

  // Already dd/mm/yyyy or d/m/yyyy or dd-mm-yyyy or dd.mm.yyyy
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const dd = Number(dmy[1]);
    const mm = Number(dmy[2]);
    const yyyy = Number(dmy[3]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yyyy >= 1900 && yyyy <= 2100) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
    return '';
  }

  // ISO yyyy-mm-dd
  const ymd = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (ymd) {
    const yyyy = Number(ymd[1]);
    const mm = Number(ymd[2]);
    const dd = Number(ymd[3]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && yyyy >= 1900 && yyyy <= 2100) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
    return '';
  }

  return '';
}

/**
 * Chuyển đổi ngày dd/mm/yyyy (hoặc yyyy-mm-dd) sang yyyy-mm-dd dùng cho <input type="date" />.
 */
export function normalizeCccdDateToIso(raw: string | undefined | null): string {
  const vn = normalizeCccdDateToVN(raw);
  if (!vn) return '';
  const [dd, mm, yyyy] = vn.split('/');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Chuẩn hóa kết quả JSON từ Gemini Vision OCR CCCD — không bao giờ throw, bỏ trống trường mờ/rác.
 */
export function sanitizeExtractedCccdData(
  raw: Partial<Record<keyof ExtractedCccdData, unknown>> | null | undefined
): ExtractedCccdData {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  const fullNameRaw = str(raw?.fullName);
  const fullName =
    fullNameRaw && !/^(null|none|n\/a|không rõ|không có|-+)$/i.test(fullNameRaw)
      ? fullNameRaw.toLocaleUpperCase('vi-VN')
      : '';

  const digits = str(raw?.idNumber).replace(/\D/g, '');
  const idNumber = digits.length >= 9 && digits.length <= 12 ? digits : digits.slice(0, 12);

  const dateOfBirth = normalizeCccdDateToVN(str(raw?.dateOfBirth));
  const issueDate = normalizeCccdDateToVN(str(raw?.issueDate));

  const addrRaw = str(raw?.permanentAddress);
  const permanentAddress =
    addrRaw && !/^(null|none|n\/a|không rõ|không có|-+)$/i.test(addrRaw) ? addrRaw : '';

  const placeRaw = str(raw?.issuePlace);
  const issuePlace =
    placeRaw && !/^(null|none|n\/a|không rõ|không có|-+)$/i.test(placeRaw) ? placeRaw : '';

  return {
    fullName,
    idNumber,
    dateOfBirth,
    permanentAddress,
    issueDate,
    issuePlace,
  };
}

export function countExtractedCccdFields(data: ExtractedCccdData): number {
  let count = 0;
  if (data.fullName) count++;
  if (data.idNumber) count++;
  if (data.dateOfBirth) count++;
  if (data.permanentAddress) count++;
  if (data.issueDate) count++;
  if (data.issuePlace) count++;
  return count;
}
