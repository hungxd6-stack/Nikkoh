import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchBankTransaction,
  normalizeCassoPayload,
  parseStatementRows,
} from './cassoBankSync.ts';
import type { Project } from '../types/nikkoh.ts';

test('normalizeCassoPayload reads signed Casso amounts as in or out', () => {
  const list = normalizeCassoPayload({
    error: 0,
    data: {
      records: [
        {
          id: 1,
          tid: 'FT111',
          description: 'CT DEN: CDT chuyen tam ung NK-01',
          amount: 150000000,
          when: '2026-12-20 09:15:00',
          bank_sub_acc_id: '1903',
        },
        {
          id: 2,
          tid: 'FT222',
          description: 'CT DI: thanh toan NCC',
          amount: -25000000,
          when: '2026-12-21T10:00:00',
          bankSubAccId: '1903',
        },
      ],
    },
  });

  assert.equal(list.length, 2);
  assert.equal(list[0].direction, 'OUT');
  assert.equal(list[0].amount, 25000000);
  assert.equal(list[1].direction, 'IN');
  assert.equal(list[1].reference, 'FT111');
});

test('parseStatementRows reads Techcombank debit and credit columns', () => {
  const rows = [
    ['Sao ke tai khoan Techcombank'],
    ['Ngay giao dich', 'So tham chieu', 'Noi dung', 'Ghi no', 'Ghi co', 'So du'],
    ['20/12/2026', 'FT9001', 'NK-01 tam ung CĐT', '', '80.000.000', '200.000.000'],
    ['21/12/2026', 'FT9002', 'Thanh toan NCC Thep', '12.500.000', '', '187.500.000'],
  ];
  const list = parseStatementRows(rows);
  assert.equal(list.length, 2);
  assert.equal(list[0].direction, 'OUT');
  assert.equal(list[0].amount, 12500000);
  assert.equal(list[1].direction, 'IN');
  assert.equal(list[1].date, '2026-12-20');
});

test('matchBankTransaction suggests client stage from project code and amount', () => {
  const project = {
    id: 'p1',
    code: 'NK-01',
    name: 'Nha mau',
    client: 'Cong ty ABC',
    location: '',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    contractValue: 100000000,
    estimatedSubcontractorCost: 0,
    suppliers: [],
    estimatedMaterialCost: 0,
    managementCost: 0,
    diplomaticCost: 0,
    expectedProfitMargin: 0,
    bonusPoolRate: 0,
    expenses: [],
    clientVatRatePercent: 8,
    clientPaymentTerms: {
      advance1Percent: 30,
      payment2Percent: 40,
      settlementPercent: 30,
      warrantyMode: 'CASH_RETENTION',
    },
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FT1|2026-12-20|30000000|IN',
      reference: 'FT1',
      date: '2026-12-20',
      amount: 30000000,
      direction: 'IN',
      description: 'NK-01 tam ung lan 1',
      counterpartyName: 'Cong ty ABC',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'CLIENT_IN');
  assert.equal(match.projectId, 'p1');
  assert.equal(match.stage, 'ADVANCE_1');

  const tiny = matchBankTransaction(
    {
      id: 'FTTEST1|2026-12-30|1000|IN',
      reference: 'FTTEST1',
      date: '2026-12-30',
      amount: 1000,
      direction: 'IN',
      description: 'NK test',
      counterpartyName: '',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'WEBHOOK',
    },
    [project]
  );
  assert.equal(tiny.kind, 'UNMATCHED');
});

test('matchBankTransaction matches an unpaid draft DNTT from a bank outflow', () => {
  const project = {
    id: 'p1',
    code: 'NK-01',
    name: 'Nha mau',
    client: 'Cong ty ABC',
    paymentRequests: [
      {
        id: 'pr-draft',
        poId: 'po-1',
        requestNumber: 'DNTT-01',
        status: 'DRAFT',
        partnerName: 'Cong ty Perfect Home',
        requestedAmount: 14585104,
        actualPaymentAmount: 14585104,
      },
    ],
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FT2|2026-12-22|14585104|OUT',
      reference: 'FT2',
      date: '2026-12-22',
      amount: 14585104,
      direction: 'OUT',
      description: 'Thanh toan Cong ty Perfect Home',
      counterpartyName: 'Cong ty Perfect Home',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'DNTT_OUT');
  assert.equal(match.paymentRequestId, 'pr-draft');
});
