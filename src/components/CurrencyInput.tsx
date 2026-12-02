import React, { useRef } from 'react';
import { formatDotVndNumber, parseDotVndInput } from '../utils/subcontractors';

export interface CurrencyInputProps {
  value: number | undefined | null;
  onChangeValue: (nextValue: number) => void;
  id?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
  emptyWhenZero?: boolean;
  maxValue?: number;
  'data-testid'?: string;
  'aria-label'?: string;
}

export const CurrencyInput: React.FC<CurrencyInputProps> = ({
  value,
  onChangeValue,
  id,
  name,
  disabled = false,
  required = false,
  placeholder = '0',
  className = '',
  emptyWhenZero = false,
  maxValue,
  'data-testid': dataTestId,
  'aria-label': ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const safeNum =
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : 0;

  const displayValue =
    safeNum === 0 && emptyWhenZero ? '' : formatDotVndNumber(safeNum);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selectionStart = e.target.selectionStart ?? raw.length;
    const digitsBeforeCursor = raw.slice(0, selectionStart).replace(/\D/g, '').length;

    let nextNum = parseDotVndInput(raw);
    if (typeof maxValue === 'number' && Number.isFinite(maxValue)) {
      nextNum = Math.min(Math.round(maxValue), nextNum);
    }

    onChangeValue(nextNum);

    const nextFormatted =
      nextNum === 0 && emptyWhenZero ? '' : formatDotVndNumber(nextNum);

    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el || document.activeElement !== el) return;
      if (!nextFormatted) {
        el.setSelectionRange(0, 0);
        return;
      }
      if (digitsBeforeCursor === 0) {
        el.setSelectionRange(0, 0);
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
      inputMode="numeric"
      autoComplete="off"
      disabled={disabled}
      required={required}
      placeholder={placeholder}
      value={displayValue}
      onChange={handleChange}
      data-testid={dataTestId}
      aria-label={ariaLabel}
      className={className}
    />
  );
};
