/**
 * Pure validation helper for PO form fields to enforce mutually exclusive
 * green checkmark (✓) vs "BỔ SUNG" button display.
 */

export type PoFieldValidationKind =
  | 'text'
  | 'mobile'
  | 'cccd'
  | 'taxCode'
  | 'date'
  | 'bankAccount'
  | 'attachment'
  | 'email';

export interface PoFieldValidationResult {
  isValid: boolean;
  /** Non-null only when the user entered a non-empty value with an invalid format */
  errorHint: string | null;
}

function digitsOnly(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

/**
 * Validates either ISO `YYYY-MM-DD` or Vietnamese `DD/MM/YYYY` calendar dates.
 */
export function isValidDateInput(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;

  let year = 0;
  let month = 0;
  let day = 0;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const vnMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (vnMatch) {
    day = Number(vnMatch[1]);
    month = Number(vnMatch[2]);
    year = Number(vnMatch[3]);
  } else {
    return false;
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
}

/**
 * Evaluates whether a PO field is strictly valid, returning an optional concise
 * Vietnamese format hint when the user has typed an invalid non-empty value.
 */
export function isFieldValid(
  kind: PoFieldValidationKind,
  value: string | boolean | null | undefined
): PoFieldValidationResult {
  if (kind === 'attachment') {
    const ok = typeof value === 'boolean' ? value : Boolean((value || '').trim());
    return { isValid: ok, errorHint: null };
  }

  const trimmed = typeof value === 'string' ? value.trim() : '';

  switch (kind) {
    case 'text': {
      if (!trimmed) return { isValid: false, errorHint: null };
      if (trimmed.length < 2) {
        return { isValid: false, errorHint: 'Cần nhập tối thiểu 2 ký tự' };
      }
      return { isValid: true, errorHint: null };
    }

    case 'mobile': {
      if (!trimmed) return { isValid: false, errorHint: null };
      const d = digitsOnly(trimmed);
      if (!d.startsWith('0') || d.length < 10 || d.length > 11) {
        return {
          isValid: false,
          errorHint: 'SĐT phải gồm 10–11 số, bắt đầu bằng 0',
        };
      }
      return { isValid: true, errorHint: null };
    }

    case 'cccd': {
      if (!trimmed) return { isValid: false, errorHint: null };
      const d = digitsOnly(trimmed);
      if (d.length !== 12) {
        return { isValid: false, errorHint: 'Số CCCD phải đủ 12 số' };
      }
      return { isValid: true, errorHint: null };
    }

    case 'taxCode': {
      if (!trimmed) return { isValid: false, errorHint: null };
      const d = digitsOnly(trimmed);
      if (d.length < 10 || d.length > 13) {
        return { isValid: false, errorHint: 'MST phải gồm 10–13 số' };
      }
      return { isValid: true, errorHint: null };
    }

    case 'date': {
      if (!trimmed) return { isValid: false, errorHint: null };
      if (!isValidDateInput(trimmed)) {
        return { isValid: false, errorHint: 'Ngày không đúng định dạng (dd/mm/yyyy)' };
      }
      return { isValid: true, errorHint: null };
    }

    case 'bankAccount': {
      if (!trimmed) return { isValid: false, errorHint: null };
      const d = digitsOnly(trimmed);
      if (d.length < 6) {
        return { isValid: false, errorHint: 'Số tài khoản phải có ít nhất 6 số' };
      }
      return { isValid: true, errorHint: null };
    }

    case 'email': {
      if (!trimmed) return { isValid: false, errorHint: null };
      const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
      return {
        isValid: ok,
        errorHint: ok ? null : 'Email không đúng định dạng',
      };
    }

    default:
      return { isValid: Boolean(trimmed), errorHint: null };
  }
}

/**
 * Resolves mutually exclusive UI indicator state for a PO form field:
 * - 'check': show ONLY green ✓ (hide BỔ SUNG)
 * - 'bosung': show ONLY BỔ SUNG button (hide green ✓)
 * - 'none': show neither (e.g. optional empty field, or locked paid PO when invalid)
 */
export function resolveFieldIndicatorMode(params: {
  isValid: boolean;
  isOptional?: boolean;
  canRequestMissing: boolean;
  isPaidLocked: boolean;
}): 'check' | 'bosung' | 'none' {
  if (params.isValid) return 'check';
  if (params.isPaidLocked || params.isOptional || !params.canRequestMissing) {
    return 'none';
  }
  return 'bosung';
}
