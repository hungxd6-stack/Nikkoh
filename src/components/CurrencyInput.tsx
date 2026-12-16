import React, { useRef, useState } from 'react';
import { formatDotVndNumber, parseDotVndInput } from '../utils/subcontractors';

export interface CurrencyInputProps {
  value: number | undefined | null;
  onChangeValue: (nextValue: number) => void;
  onBlur?: () => void;
  id?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
  emptyWhenZero?: boolean;
  maxValue?: number;
  allowNegative?: boolean;
  'data-testid'?: string;
  'aria-label'?: string;
}

export const CurrencyInput: React.FC<CurrencyInputProps> = ({
  value,
  onChangeValue,
  onBlur,
  id,
  name,
  disabled = false,
  required = false,
  placeholder = '0',
  className = '',
  emptyWhenZero = false,
  maxValue,
  allowNegative = false,
  'data-testid': dataTestId,
  'aria-label': ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [pendingMinus, setPendingMinus] = useState(false);

  const safeNum =
    typeof value === 'number' && Number.isFinite(value)
      ? allowNegative
        ? Math.round(value)
        : value > 0
          ? Math.round(value)
          : 0
      : 0;

  const formatSigned = (num: number, keepPendingMinus = false): string => {
    if (num === 0) {
      if (allowNegative && keepPendingMinus) return '-';
      return emptyWhenZero ? '' : '0';
    }
    if (num < 0 && allowNegative) {
      return `-${formatDotVndNumber(Math.abs(num))}`;
    }
    return formatDotVndNumber(num);
  };

  const displayValue = formatSigned(safeNum, pendingMinus);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selectionStart = e.target.selectionStart ?? raw.length;
    const digitsBeforeCursor = raw.slice(0, selectionStart).replace(/\D/g, '').length;

    const minusCount = (raw.match(/-/g) ?? []).length;
    const isNeg = allowNegative && minusCount % 2 === 1;

    let absNum = parseDotVndInput(raw);
    if (typeof maxValue === 'number' && Number.isFinite(maxValue)) {
      absNum = Math.min(Math.round(maxValue), absNum);
    }

    const nextPendingMinus = isNeg && absNum === 0;
    setPendingMinus(nextPendingMinus);

    const nextNum = absNum === 0 ? 0 : isNeg ? -absNum : absNum;
    onChangeValue(nextNum);

    const nextFormatted = formatSigned(nextNum, nextPendingMinus);

    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el || document.activeElement !== el) return;
      if (!nextFormatted) {
        el.setSelectionRange(0, 0);
        return;
      }
      if (digitsBeforeCursor === 0) {
        const pos = nextFormatted.startsWith('-') ? 1 : 0;
        el.setSelectionRange(pos, pos);
        return;
      }
      let seenDigits = 0;
      let targetPos = nextFormatted.length;
      for (let i = 0; i < nextFormatted.length; i++) {
        if (/\d/.test(nextFormatted[i])) {
          seenDigits += 1;
        }
        if (seenDigits === digitsBeforeCursor) {
          targetPos = i + 1;
          break;
        }
      }
      el.setSelectionRange(targetPos, targetPos);
    });
  };

  return (
    <input
      ref={inputRef}
      id={id}
      name={name}
      type="text"
      inputMode={allowNegative ? 'text' : 'numeric'}
      autoComplete="off"
      disabled={disabled}
      required={required}
      placeholder={placeholder}
      value={displayValue}
      onChange={handleChange}
      onBlur={onBlur}
      data-testid={dataTestId}
      aria-label={ariaLabel}
      className={className}
    />
  );
};
