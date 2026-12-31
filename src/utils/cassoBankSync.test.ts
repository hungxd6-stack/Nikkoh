import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadBankTxInbox,
  matchBankTransaction,
  normalizeCassoPayload,
  parseStatementRows,
  saveBankTxInbox,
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

test('matchBankTransaction prefers the compact PO bank code in the transfer memo', () => {
  const project = {
    id: 'p-969',
    code: 'NK-2026-969',
    name: 'StarKitchen',
    purchaseOrders: [
      {
        id: 'po-dien-03',
        poNumber: '2026.12.03. NK - NK-2026-969 - DIEN - 03',
        partnerCode: 'DIEN',
        status: 'COMPLETED',
      },
      {
        id: 'po-dien-08',
        poNumber: '2026.12.20. NK - NK-2026-969 - DIEN - 08',
        partnerCode: 'DIEN',
        status: 'COMPLETED',
      },
    ],
    paymentRequests: [
      {
        id: 'pr-d1',
        poId: 'po-dien-03',
        installmentOrder: 1,
        requestNumber: 'DNTT-D01',
        status: 'APPROVED_WAITING_PAYMENT',
        partnerName: 'Perfect Home',
        requestedAmount: 4813992,
        actualPaymentAmount: 4813992,
        poNumberDisplay: 'DIEN - 03',
      },
      {
        id: 'pr-d2',
        poId: 'po-dien-08',
        installmentOrder: 1,
        requestNumber: 'DNTT-D08',
        status: 'DRAFT',
        partnerName: 'Perfect Home',
        requestedAmount: 14585104,
        actualPaymentAmount: 14585104,
        poNumberDisplay: 'DIEN - 08',
      },
    ],
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FT3|2026-12-22|4813992|OUT',
      reference: 'FT3',
      date: '2026-12-22',
      amount: 4813992,
      direction: 'OUT',
      description: 'NK969DIEN03D01 TT Perfect Home',
      counterpartyName: 'Perfect Home',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'DNTT_OUT');
  assert.equal(match.paymentRequestId, 'pr-d1');
});

test('matchBankTransaction treats a full PO transfer as one payment when DNTT was split', () => {
  const project = {
    id: 'p-969',
    code: 'NK-2026-969',
    name: 'StarKitchen',
    purchaseOrders: [
      {
        id: 'po-dien-08',
        poNumber: '2026.12.22. NK - NK-2026-969 - DIEN - 08',
        partnerCode: 'DIEN',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        status: 'COMPLETED',
        preTaxAmount: 13_504_726,
        vatPercent: 8,
        installments: [
          { id: 'i1', label: 'Đợt 1 - Tạm ứng', percent: 30, amount: 4_375_531, isPaid: false },
          { id: 'i2', label: 'Đợt 2 - Quyết toán', percent: 70, amount: 10_209_573, isPaid: false },
        ],
      },
    ],
    paymentRequests: [
      {
        id: 'pr-d08-1',
        poId: 'po-dien-08',
        installmentOrder: 1,
        requestNumber: 'DNTT-D08-1',
        status: 'DRAFT',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        requestedAmount: 4_375_531,
        actualPaymentAmount: 4_375_531,
      },
      {
        id: 'pr-d08-2',
        poId: 'po-dien-08',
        installmentOrder: 2,
        requestNumber: 'DNTT-D08-2',
        status: 'DRAFT',
        partnerName: 'CÔNG TY CỔ PHẦN PERFECTHOME VIỆT NAM',
        requestedAmount: 10_209_573,
        actualPaymentAmount: 10_209_573,
      },
    ],
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FT8|2026-12-29|14585104|OUT',
      reference: 'FT8',
      date: '2026-12-29',
      amount: 14585104,
      direction: 'OUT',
      description: 'TT Perfect Home vat tu dien',
      counterpartyName: 'CONG TY CO PHAN PERFECTHOME VIET NAM',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'DNTT_OUT');
  assert.equal(match.paymentRequestId, 'pr-d08-1');
  assert.match(match.reason, /tổng PO/);
});

test('matchBankTransaction attaches a paid DNTT instead of creating Chi phí khác', () => {
  const project = {
    id: 'p-582',
    code: 'NK-2026-582',
    name: 'Starkitchen 11A LQS',
    purchaseOrders: [
      {
        id: 'po-dha',
        poNumber: 'THẠCH CAO - 07',
        partnerName: 'CÔNG TY TNHH NỘI THẤT VÀ XÂY DỰNG DŨNG HÀ',
        bankAccountHolder: 'CONG TY TNHH NOI THAT VA XAY DUNG DUNG HA',
        status: 'COMPLETED',
        installments: [{ id: 'i1', amount: 2711383, isPaid: true }],
      },
    ],
    paymentRequests: [
      {
        id: 'pr-dha',
        poId: 'po-dha',
        requestNumber: 'DNTT-DHA',
        status: 'PAID',
        partnerName: 'CÔNG TY TNHH NỘI THẤT VÀ XÂY DỰNG DŨNG HÀ',
        requestedAmount: 2711383,
        actualPaymentAmount: 2711383,
        voucherNumber: '',
      },
    ],
    expenses: [],
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FTDHA|2026-11-11|2711383|OUT',
      reference: 'FTDHA',
      date: '2026-11-11',
      amount: 2711383,
      direction: 'OUT',
      description: 'TT CTY DUNG HA thach cao STAR KITCHEN LY QUOC SU',
      counterpartyName: 'CONG TY TNHH NOI THAT VA XAY DUNG DUNG HA',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'DNTT_OUT');
  assert.equal(match.paymentRequestId, 'pr-dha');
  assert.equal(match.alreadyPaid, true);
});

test('matchBankTransaction attaches a declared management expense instead of creating a duplicate', () => {
  const project = {
    id: 'p-582',
    code: 'NK-2026-582',
    name: 'Starkitchen 11A LQS',
    purchaseOrders: [],
    paymentRequests: [],
    expenses: [
      {
        id: 'exp-mgmt',
        category: 'Chi phí quản lý',
        description: 'Chi phí quản lý',
        preTaxAmount: 40000000,
        vatPercent: 0,
        tncnPercent: 0,
        approvalStatus: 'Đã duyệt',
        recipientName: 'Trần Tăng Cường',
        date: '2026-12-03',
      },
    ],
  } as unknown as Project;

  const match = matchBankTransaction(
    {
      id: 'FTTTC|2026-12-04|40000000|OUT',
      reference: 'FTTTC',
      date: '2026-12-04',
      amount: 40000000,
      direction: 'OUT',
      description: 'TT THEO HD TU VAN GIAM SAT STAR KITCHEN LY QUOC SU',
      counterpartyName: 'TRAN TANG CUONG',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '1903',
      source: 'STATEMENT',
    },
    [project]
  );

  assert.equal(match.kind, 'EXPENSE_ATTACH');
  assert.equal(match.expenseId, 'exp-mgmt');
});

test('saveBankTxInbox frees rebuildable cache and retries after localStorage quota error', () => {
  const store = new Map<string, string>();
  let failNextInboxWrite = true;
  const localStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (key === 'nikkoh_bank_tx_inbox_v1' && failNextInboxWrite) {
        failNextInboxWrite = false;
        const err = new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'nikkoh_bank_tx_inbox_v1' exceeded the quota.");
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
  store.set('nikkoh_auth_session', '{"ok":true}');
  store.set('nikkoh_staff_avatar_cache', 'x'.repeat(2000));
  (globalThis as { window?: { localStorage: typeof localStorage } }).window = { localStorage };

  const saved = saveBankTxInbox([
    {
      id: 'FT1|2026-12-18|1000|OUT',
      reference: 'FT1',
      date: '2026-12-18',
      amount: 1000,
      direction: 'OUT',
      description: 'TT NCC',
      counterpartyName: 'NCC',
      counterpartyAccount: '',
      bankName: 'Techcombank',
      accountNumber: '',
      source: 'CASSO',
    },
  ]);

  assert.equal(saved.ok, true);
  assert.equal(store.has('nikkoh_staff_avatar_cache'), false);
  assert.equal(store.has('nikkoh_auth_session'), true);
  assert.equal(loadBankTxInbox().length, 1);
});
