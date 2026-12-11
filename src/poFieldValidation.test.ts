import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isFieldValid,
  isValidDateInput,
  resolveFieldIndicatorMode,
} from './poFieldValidation';

test('text validation requires at least 2 trimmed characters', () => {
  assert.deepEqual(isFieldValid('text', ''), { isValid: false, errorHint: null });
  assert.equal(isFieldValid('text', ' A ').isValid, false);
  assert.ok(isFieldValid('text', 'A').errorHint);
  assert.deepEqual(isFieldValid('text', 'Vũ Văn Dưỡng'), {
    isValid: true,
    errorHint: null,
  });
});

test('mobile validation accepts 10-11 digits starting with 0', () => {
  assert.equal(isFieldValid('mobile', '0912 345 678').isValid, true);
  assert.equal(isFieldValid('mobile', '02834567890').isValid, true);
  assert.equal(isFieldValid('mobile', '1912345678').isValid, false);
  assert.equal(isFieldValid('mobile', '09123').isValid, false);
  assert.ok(isFieldValid('mobile', '09123').errorHint);
  assert.equal(isFieldValid('mobile', '').errorHint, null);
});

test('cccd validation requires exact 12 digits and taxCode accepts 10-13 digits', () => {
  assert.equal(isFieldValid('cccd', '036091012345').isValid, true);
  assert.equal(isFieldValid('cccd', '03609101234').isValid, false);
  assert.equal(isFieldValid('cccd', '03609101234').errorHint, 'Số CCCD phải đủ 12 số');

  assert.equal(isFieldValid('taxCode', '0107745076').isValid, true);
  assert.equal(isFieldValid('taxCode', '0107745076-001').isValid, true);
  assert.equal(isFieldValid('taxCode', '01077450').isValid, false);
});

test('date validation checks real calendar ISO and dd/mm/yyyy formats', () => {
  assert.equal(isValidDateInput('1991-05-20'), true);
  assert.equal(isValidDateInput('20/05/1991'), true);
  assert.equal(isValidDateInput('31/02/2020'), false);
  assert.equal(isValidDateInput('2026-13-01'), false);
  assert.equal(isFieldValid('date', 'abc').isValid, false);
});

test('bankAccount requires at least 6 digits and attachment checks presence', () => {
  assert.equal(isFieldValid('bankAccount', '12345').isValid, false);
  assert.equal(isFieldValid('bankAccount', '040 100 123456').isValid, true);
  assert.equal(isFieldValid('attachment', '').isValid, false);
  assert.equal(isFieldValid('attachment', 'https://cdn.example.com/a.jpg').isValid, true);
  assert.equal(isFieldValid('attachment', true).isValid, true);
});

test('resolveFieldIndicatorMode enforces mutual exclusivity and paid lock', () => {
  // Valid field: ALWAYS only green checkmark, NEVER bosung
  assert.equal(
    resolveFieldIndicatorMode({
      isValid: true,
      canRequestMissing: true,
      isPaidLocked: false,
    }),
    'check'
  );
  // Invalid required field: ONLY bosung when not paid-locked
  assert.equal(
    resolveFieldIndicatorMode({
      isValid: false,
      canRequestMissing: true,
      isPaidLocked: false,
    }),
    'bosung'
  );
  // Paid-locked PO: hides bosung even if invalid
  assert.equal(
    resolveFieldIndicatorMode({
      isValid: false,
      canRequestMissing: true,
      isPaidLocked: true,
    }),
    'none'
  );
  // Optional empty field (e.g. Email): never shows bosung
  assert.equal(
    resolveFieldIndicatorMode({
      isValid: false,
      isOptional: true,
      canRequestMissing: true,
      isPaidLocked: false,
    }),
    'none'
  );
});
