import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const url = (process.env.VITE_SUPABASE_URL || '').trim();
const key = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
if (!url || !key) {
  console.error('Missing Supabase env');
  process.exit(1);
}

const PROJECT_ID = 'p-1796187806394';
const PO_ID = 'po-1796275544477-135';
const PR_NUMBER = 'DNTT-20261203-DIEN-D01';
const KT02_ID = 'kt02-c-ctr-1796203276748-99';
const PAID = 4_813_992;
const SETTLEMENT = 19_399_096;
const NOW = new Date().toISOString();

const supabase = createClient(url, key);
const { data, error } = await supabase
  .from('du_an')
  .select('id, sample_header, updated_at')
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

const poIdx = purchaseOrders.findIndex((p) => p.id === PO_ID);
const prIdx = paymentRequests.findIndex((r) => r.requestNumber === PR_NUMBER);
const ktIdx = kt02Entries.findIndex((e) => e.id === KT02_ID);
if (poIdx < 0 || prIdx < 0 || ktIdx < 0) {
  console.error('Perfect Home records not found', { poIdx, prIdx, ktIdx });
  process.exit(1);
}

const po = { ...purchaseOrders[poIdx] };
const pr = { ...paymentRequests[prIdx] };
const kt = { ...kt02Entries[ktIdx] };

console.log(
  JSON.stringify(
    {
      before: {
        poInstallment: po.installments?.[0]?.amount,
        poSettlement: po.finalSettlementAmount,
        prRequested: pr.requestedAmount,
        prPaid: pr.actualPaymentAmount,
        prContract: pr.contractTotalAmount,
        ktPaid: kt.installments?.[0]?.amount,
        ktSettled: kt.settledAmount,
        ktStatus: kt.status,
      },
    },
    null,
    2
  )
);

if (process.argv.includes('--apply')) {
  po.installments = (po.installments || []).map((inst, idx) =>
    idx === 0 ? { ...inst, amount: PAID, isPaid: true, paidDate: inst.paidDate || '2026-12-07' } : inst
  );
  po.updatedAt = NOW;

  pr.requestedAmount = PAID;
  pr.actualPaymentAmount = PAID;
  pr.contractTotalAmount = PAID;
  pr.updatedAt = NOW;
  pr.editHistory = [
    {
      id: `pr-restore-paid-${Date.now()}`,
      fieldKey: 'actualPaymentAmount',
      fieldLabel: 'Khôi phục số đã chi gốc sau khi lưu quyết toán',
      oldValue: '19.399.096 ₫',
      newValue: '4.813.992 ₫',
      editedBy: 'Hệ thống',
      editedAt: NOW,
    },
    ...(Array.isArray(pr.editHistory) ? pr.editHistory : []),
  ];

  kt.installments = (kt.installments || []).map((inst, idx) =>
    idx === 0 ? { ...inst, amount: PAID } : inst
  );
  kt.status = 'Đã tạm ứng';
  kt.isSettled = false;
  kt.updatedAt = NOW;
  kt.editHistory = [
    {
      id: `kt-restore-paid-${Date.now()}`,
      fieldLabel: 'Khôi phục số đã chi gốc',
      oldValue: '19.399.096 ₫',
      newValue: '4.813.992 ₫',
      editedBy: 'Hệ thống',
      editedAt: NOW,
    },
    ...(Array.isArray(kt.editHistory) ? kt.editHistory : []),
  ];

  purchaseOrders[poIdx] = po;
  paymentRequests[prIdx] = pr;
  kt02Entries[ktIdx] = kt;
  header._purchaseOrders = purchaseOrders;
  header._paymentRequests = paymentRequests;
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
  const vPo = (vHeader._purchaseOrders || []).find((p) => p.id === PO_ID);
  const vPr = (vHeader._paymentRequests || []).find((r) => r.requestNumber === PR_NUMBER);
  const vKt = (vHeader._kt02Entries || []).find((e) => e.id === KT02_ID);
  console.log(
    JSON.stringify(
      {
        after: {
          poInstallment: vPo?.installments?.[0]?.amount,
          poSettlement: vPo?.finalSettlementAmount,
          prRequested: vPr?.requestedAmount,
          prPaid: vPr?.actualPaymentAmount,
          prContract: vPr?.contractTotalAmount,
          ktPaid: vKt?.installments?.[0]?.amount,
          ktSettled: vKt?.settledAmount,
          ktStatus: vKt?.status,
        },
      },
      null,
      2
    )
  );
}
