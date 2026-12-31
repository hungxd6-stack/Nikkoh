export const CASSO_DEFAULT_LOOKBACK_DAYS = 90;
export const CASSO_MAX_LOOKBACK_DAYS = 180;

export function toIsoDateLocal(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shiftIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function defaultCassoLookbackRange(today = new Date()): { fromDate: string; toDate: string } {
  const toDate = toIsoDateLocal(today);
  return {
    fromDate: shiftIsoDate(toDate, -CASSO_DEFAULT_LOOKBACK_DAYS),
    toDate,
  };
}

export function resolveCassoDateRange(opts?: {
  fromDate?: string;
  toDate?: string;
  today?: Date;
}): { fromDate: string; toDate: string } {
  const fallback = defaultCassoLookbackRange(opts?.today ?? new Date());
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(opts?.toDate || '') ? String(opts?.toDate) : fallback.toDate;
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(opts?.fromDate || '')
    ? String(opts?.fromDate)
    : shiftIsoDate(toDate, -CASSO_DEFAULT_LOOKBACK_DAYS);

  if (fromDate > toDate) {
    throw new Error('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  }

  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  const days = Math.round((toMs - fromMs) / 86_400_000);
  if (days > CASSO_MAX_LOOKBACK_DAYS) {
    throw new Error(`Mỗi lần chỉ lấy được tối đa ${CASSO_MAX_LOOKBACK_DAYS} ngày sao kê.`);
  }

  return { fromDate, toDate };
}
