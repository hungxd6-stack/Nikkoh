import type { PaymentRequest, Project, PurchaseOrder } from '../types/nikkoh';
import { computePoFinancials, extractPoSeqToken } from './purchaseOrders';

export type PoWorkbookSheetKind = 'PO' | 'DNTT';

export interface PoWorkbookSheet {
  id: string;
  kind: PoWorkbookSheetKind;
  poId: string;
  paymentRequestId?: string;
  installmentId?: string;
  vendorKey: string;
  vendorName: string;
  label: string;
  poNumber: string;
  workScope: string;
  amount: number;
  statusLabel: string;
  cancelled: boolean;
  searchText: string;
}

function normalizeVendorKey(raw?: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function formatSeqLabel(seq: string): string {
  const addendum = seq.match(/^(\d+)-PS0*(\d+)$/i);
  if (addendum) return `PO-${addendum[1]}-PS${Number(addendum[2])}`;
  return `PO-${seq}`;
}

export function formatPoSheetLabel(po: PurchaseOrder, purchaseOrders: PurchaseOrder[]): string {
  const seq = extractPoSeqToken(po.poNumber);
  const label = formatSeqLabel(seq);
  const collisions = purchaseOrders
    .filter((item) => extractPoSeqToken(item.poNumber) === seq)
    .sort((a, b) => {
      const dateCmp = String(a.poDate || '').localeCompare(String(b.poDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.id).localeCompare(String(b.id));
    });
  if (collisions.length <= 1) return label;
  const index = collisions.findIndex((item) => item.id === po.id);
  return index <= 0 ? label : `${label} · ${index + 1}`;
}

export function formatAddendumSheetLabel(
  po: PurchaseOrder,
  addendum: { addendumPoNumber?: string },
  purchaseOrders: PurchaseOrder[],
  index: number
): string {
  const fromNumber = (addendum.addendumPoNumber || '').toUpperCase().match(/-PS0*(\d+)\s*$/);
  const suffix = fromNumber ? Number(fromNumber[1]) : index + 1;
  return `${formatPoSheetLabel(po, purchaseOrders)}-PS${suffix}`;
}

export function formatDnttTabLabel(request: PaymentRequest): string {
  const order = request.installmentOrder || 1;
  if (request.isAdHocSplit || request.isRemainderSplit) return `ĐNTT-${order} bổ sung`;
  return `ĐNTT-${order}`;
}

function poSeqLabel(po: PurchaseOrder, purchaseOrders: PurchaseOrder[]): string {
  return formatPoSheetLabel(po, purchaseOrders);
}

function dnttRoundLabel(request: PaymentRequest): string {
  if (request.isAdHocSplit || request.isRemainderSplit) {
    return `ĐNTT lần ${request.installmentOrder || 1} bổ sung`;
  }
  return `ĐNTT lần ${request.installmentOrder || 1}`;
}

function poStatusLabel(po: PurchaseOrder): string {
  if (po.status === 'CANCELLED') return 'Đã hủy';
  if (po.directorApproval) return 'Đã duyệt';
  if (po.status === 'COMPLETED') return 'Chờ duyệt';
  return 'Đang lập';
}

function dnttStatusLabel(request: PaymentRequest): string {
  if (request.status === 'PAID') return 'Đã chi';
  if (request.status === 'APPROVED_WAITING_PAYMENT') return 'Chờ chi';
  if (request.status === 'DRAFT') return 'Nháp';
  return 'Đang xử lý';
}

export function buildPoWorkbookSheets(
  project: Pick<Project, 'purchaseOrders' | 'paymentRequests'>
): PoWorkbookSheet[] {
  const purchaseOrders = [...(project.purchaseOrders ?? [])].sort((a, b) => {
    const dateCmp = String(a.poDate || '').localeCompare(String(b.poDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(a.poNumber || '').localeCompare(String(b.poNumber || ''));
  });
  const requests = project.paymentRequests ?? [];
  const sheets: PoWorkbookSheet[] = [];

  for (const po of purchaseOrders) {
    const vendorName = po.partnerName || 'Nhà cung cấp';
    const vendorKey = normalizeVendorKey(vendorName) || po.id;
    const vendorPos = purchaseOrders.filter(
      (item) => (normalizeVendorKey(item.partnerName) || item.id) === vendorKey
    );
    const poLabel = poSeqLabel(po, vendorPos);
    const fin = computePoFinancials(po);
    const cancelled = po.status === 'CANCELLED';
    sheets.push({
      id: `po:${po.id}`,
      kind: 'PO',
      poId: po.id,
      vendorKey,
      vendorName,
      label: cancelled ? `${poLabel} · Đã hủy` : poLabel,
      poNumber: po.poNumber,
      workScope: po.workScope || '',
      amount: fin.totalAmount,
      statusLabel: poStatusLabel(po),
      cancelled,
      searchText: `${poLabel} ${po.poNumber} ${vendorName} ${po.workScope || ''} ${po.partnerCode || ''}`,
    });

    const poRequests = requests
      .filter((request) => request.poId === po.id)
      .sort((a, b) => (a.installmentOrder || 0) - (b.installmentOrder || 0));

    for (const request of poRequests) {
      const roundLabel = dnttRoundLabel(request);
      sheets.push({
        id: `dntt:${request.id}`,
        kind: 'DNTT',
        poId: po.id,
        paymentRequestId: request.id,
        installmentId: request.installmentId,
        vendorKey,
        vendorName,
        label: `${poLabel} · ${roundLabel}`,
        poNumber: po.poNumber,
        workScope: request.installmentLabel || po.workScope || '',
        amount: Math.round(request.actualPaymentAmount || request.requestedAmount || 0),
        statusLabel: dnttStatusLabel(request),
        cancelled,
        searchText: `${poLabel} ${roundLabel} ${request.requestNumber} ${po.poNumber} ${vendorName} ${request.installmentLabel || ''}`,
      });
    }
  }

  return sheets;
}

export function findPoWorkbookSheet(
  sheets: PoWorkbookSheet[],
  focus: {
    poId?: string | null;
    paymentRequestId?: string | null;
    installmentId?: string | null;
    preferDntt?: boolean;
  }
): PoWorkbookSheet | undefined {
  if (focus.paymentRequestId) {
    const byRequest = sheets.find((sheet) => sheet.paymentRequestId === focus.paymentRequestId);
    if (byRequest) return byRequest;
  }
  if (focus.poId && focus.installmentId) {
    const byInstallment = sheets.find(
      (sheet) => sheet.poId === focus.poId && sheet.installmentId === focus.installmentId
    );
    if (byInstallment) return byInstallment;
  }
  if (focus.poId && focus.preferDntt) {
    const firstDntt = sheets.find((sheet) => sheet.poId === focus.poId && sheet.kind === 'DNTT');
    if (firstDntt) return firstDntt;
  }
  if (focus.poId) {
    return sheets.find((sheet) => sheet.poId === focus.poId && sheet.kind === 'PO');
  }
  return undefined;
}

export function sheetsForVendor(
  sheets: PoWorkbookSheet[],
  vendorKey: string
): PoWorkbookSheet[] {
  return sheets.filter((sheet) => sheet.vendorKey === vendorKey);
}
