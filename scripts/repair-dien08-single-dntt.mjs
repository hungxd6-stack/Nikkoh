import { createClient } from '@supabase/supabase-js';
import fs from 'fs';

const env = Object.fromEntries(
  fs
    .readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf('=');
      return [line.slice(0, idx), line.slice(idx + 1)];
    })
);

const PROJECT_ID = 'p-1796187806394';
const PO08_ID = 'po-1797930031439-575';
const NCC09_ID = 'po-1798173126459-636';
const PAID = 14_585_104;
const PAID_DATE = '2026-12-29';
const NOW = new Date().toISOString();

const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
const { data, error } = await supabase
  .from('du_an')
  .select('sample_header')
  .eq('id', PROJECT_ID)
  .maybeSingle();

if (error || !data) {
  console.error('Read failed:', error?.message || 'no row');
  process.exit(1);
}

const header = { ...(data.sample_header || {}) };
const purchaseOrders = Array.isArray(header._purchaseOrders) ? [...header._purchaseOrders] : [];
const paymentRequests = Array.isArray(header._paymentRequests) ? [...header._paymentRequests] : [];
const kt02Entries = Array.isArray(header._kt02Entries) ? [...header._kt02Entries] : [];

const po08Idx = purchaseOrders.findIndex((po) => po.id === PO08_ID);
const nccIdx = purchaseOrders.findIndex((po) => po.id === NCC09_ID);
const paidNcc = paymentRequests.find((req) => req.poId === NCC09_ID && req.status === 'PAID');
const d08Reqs = paymentRequests.filter((req) => req.poId === PO08_ID);
const kt08Idx = kt02Entries.findIndex((entry) => entry.purchaseOrderId === PO08_ID);

if (po08Idx < 0 || nccIdx < 0 || !paidNcc || d08Reqs.length === 0 || kt08Idx < 0) {
  console.error('Required Perfect Home records not found', {
    po08Idx,
    nccIdx,
    hasPaidNcc: Boolean(paidNcc),
    d08ReqCount: d08Reqs.length,
    kt08Idx,
  });
  process.exit(1);
}

const po08 = { ...purchaseOrders[po08Idx] };
const ncc = { ...purchaseOrders[nccIdx] };
const keepInst = { ...(po08.installments || [])[0] };
const keepReq = { ...(d08Reqs.find((req) => req.installmentOrder === 1) || d08Reqs[0]) };

console.log(
  JSON.stringify(
    {
      before: {
        po08Installments: (po08.installments || []).map((inst) => ({
          label: inst.label,
          amount: inst.amount,
          isPaid: inst.isPaid,
        })),
        po08Requests: d08Reqs.map((req) => ({
          requestNumber: req.requestNumber,
          amount: req.actualPaymentAmount || req.requestedAmount,
          status: req.status,
        })),
        nccPaid: {
          requestNumber: paidNcc.requestNumber,
          amount: paidNcc.actualPaymentAmount,
          status: paidNcc.status,
          paidDate: paidNcc.paidDate,
        },
      },
    },
    null,
    2
  )
);

if (!process.argv.includes('--apply')) {
  process.exit(0);
}

po08.installments = [
  {
    ...keepInst,
    label: 'Đợt 1 - Thanh toán một lần',
    percent: 100,
    amount: PAID,
    dueCondition: 'Thanh toán một lần theo biên lai ngân hàng',
    isPaid: true,
    paidDate: paidNcc.paidDate || PAID_DATE,
    paidByName: paidNcc.paidByName,
    voucherNumber: paidNcc.voucherNumber || '',
    linkedPaymentRequestId: keepReq.id,
  },
];
po08.updatedAt = NOW;

keepReq.installmentId = po08.installments[0].id;
keepReq.installmentOrder = 1;
keepReq.installmentLabel = 'Đợt 1 - Thanh toán một lần';
keepReq.installmentPercent = 100;
keepReq.requestedAmount = PAID;
keepReq.actualPaymentAmount = PAID;
keepReq.contractTotalAmount = PAID;
keepReq.status = 'PAID';
keepReq.paidDate = paidNcc.paidDate || PAID_DATE;
keepReq.paidAt = paidNcc.paidAt || NOW;
keepReq.paidById = paidNcc.paidById;
keepReq.paidByName = paidNcc.paidByName;
keepReq.voucherNumber = paidNcc.voucherNumber;
keepReq.note = 'Thanh toán một lần theo biên lai ngân hàng';
keepReq.updatedAt = NOW;
keepReq.editHistory = [
  {
    id: `pr-collapse-full-bank-${Date.now()}`,
    fieldKey: 'actualPaymentAmount',
    fieldLabel: 'Gộp ĐNTT theo biên lai ngân hàng một lần',
    oldValue: '4.375.531 + 10.209.573',
    newValue: '14.585.104',
    editedBy: 'Hệ thống',
    editedAt: NOW,
  },
  ...(Array.isArray(keepReq.editHistory) ? keepReq.editHistory : []),
];

ncc.installments = (ncc.installments || []).map((inst) =>
  inst.isPaid
    ? {
        ...inst,
        isPaid: false,
        paidDate: undefined,
        paidByName: undefined,
        voucherNumber: undefined,
      }
    : inst
);
ncc.updatedAt = NOW;

const nextRequests = paymentRequests
  .filter((req) => !(req.poId === PO08_ID && req.id !== keepReq.id))
  .map((req) => {
    if (req.id === keepReq.id) return keepReq;
    if (req.id === paidNcc.id) {
      return {
        ...req,
        status: 'DRAFT',
        paidDate: undefined,
        paidAt: undefined,
        paidById: undefined,
        paidByName: undefined,
        voucherNumber: undefined,
        note: 'Biên lai đã chuyển sang PO DIEN-08 vì thanh toán một lần đúng tổng PO đó',
        updatedAt: NOW,
      };
    }
    return req;
  });

const kt08 = { ...kt02Entries[kt08Idx] };
kt08.installments = [
  {
    id: `kt02-po-${po08.installments[0].id}`,
    date: paidNcc.paidDate || PAID_DATE,
    note: 'Thanh toán một lần theo biên lai ngân hàng',
    label: `Đợt 1 - Thanh toán một lần (${po08.poNumber})`,
    amount: PAID,
    approved: true,
    approvedAt: NOW,
    approvedBy: paidNcc.paidByName || 'Hệ thống',
  },
];
kt08.status = 'Đã duyệt chi';
kt08.updatedAt = NOW;

purchaseOrders[po08Idx] = po08;
purchaseOrders[nccIdx] = ncc;
kt02Entries[kt08Idx] = kt08;
header._purchaseOrders = purchaseOrders;
header._paymentRequests = nextRequests;
header._kt02Entries = kt02Entries;

const { error: writeError } = await supabase
  .from('du_an')
  .update({ sample_header: header, updated_at: NOW })
  .eq('id', PROJECT_ID);

if (writeError) {
  console.error('Write failed:', writeError.message);
  process.exit(1);
}

const { data: verify, error: verifyError } = await supabase
  .from('du_an')
  .select('sample_header')
  .eq('id', PROJECT_ID)
  .maybeSingle();

if (verifyError || !verify) {
  console.error('Verify read failed:', verifyError?.message || 'no row');
  process.exit(1);
}

const vHeader = verify.sample_header || {};
const vPo = (vHeader._purchaseOrders || []).find((po) => po.id === PO08_ID);
const vReqs = (vHeader._paymentRequests || []).filter((req) => req.poId === PO08_ID);
const vNccPaid = (vHeader._paymentRequests || []).find((req) => req.id === paidNcc.id);
const vKt = (vHeader._kt02Entries || []).find((entry) => entry.purchaseOrderId === PO08_ID);

console.log(
  JSON.stringify(
    {
      after: {
        po08Installments: (vPo?.installments || []).map((inst) => ({
          label: inst.label,
          amount: inst.amount,
          isPaid: inst.isPaid,
          paidDate: inst.paidDate,
        })),
        po08Requests: vReqs.map((req) => ({
          requestNumber: req.requestNumber,
          amount: req.actualPaymentAmount || req.requestedAmount,
          status: req.status,
          paidDate: req.paidDate,
        })),
        nccRequestStatus: vNccPaid?.status,
        kt08Paid: vKt?.installments?.[0]?.amount,
        kt08Status: vKt?.status,
      },
    },
    null,
    2
  )
);
