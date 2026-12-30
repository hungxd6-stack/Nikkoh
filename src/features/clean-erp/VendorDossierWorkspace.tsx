import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type { PaymentRequest, Project, PurchaseOrder, UserAccount } from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import type { UpsertPurchaseOrderPayload } from '../../utils/purchaseOrders';
import type {
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  UpsertPaymentRequestPayload,
} from '../../utils/paymentRequests';
import type { PoWorkflowCustody } from '../../utils/poWorkflowCustody';
import {
  checkVendorDossierFile,
  type DossierCheckFinding,
  type DossierDocSlot,
} from '../../utils/vendorDossierAiCheck';
import { PurchaseOrderPdfModal } from '../../components/PurchaseOrderPdfModal';
import { PaymentRequestPdfModal } from '../../components/PaymentRequestPdfModal';
import { ZoomableDocumentViewport } from '../../components/ZoomableDocumentViewport';

export type DossierDocFile = {
  fileName: string;
  fileUrl: string;
};

export type VendorDossierModel = {
  rowKey: string;
  vendorName: string;
  scopeSummary: string;
  custody: PoWorkflowCustody;
  grossTotal: number;
  paidAmount: number;
  remainingAmount: number;
  needsMyAction?: boolean;
  missingRequiredDocs?: boolean;
  deliveryStatus?: 'OK' | 'SOON' | 'OVERDUE' | 'NONE';
  waitingLabel?: string;
  nextActionLabel?: string;
  po?: PurchaseOrder;
  docs: {
    HD: DossierDocFile[];
    PLHD: DossierDocFile[];
    NT: DossierDocFile[];
    TL: DossierDocFile[];
    PXK: DossierDocFile[];
  };
};

type RightPane = 'DNTT' | 'CONTRACT' | 'ADDENDUM' | 'PXK' | 'RECEIPT' | 'ACCEPTANCE';

function payloadFromPo(po: PurchaseOrder, patch: Partial<PurchaseOrder>): UpsertPurchaseOrderPayload {
  const next = { ...po, ...patch };
  return {
    id: po.id,
    poNumber: next.poNumber,
    poDate: next.poDate,
    partnerType: next.partnerType,
    partnerCode: next.partnerCode || '',
    partnerName: next.partnerName,
    partnerAttention: next.partnerAttention || '',
    partnerAddress: next.partnerAddress || '',
    partnerEmail: next.partnerEmail || '',
    partnerMobile: next.partnerMobile || '',
    partnerTaxCode: next.partnerTaxCode || '',
    refText: next.refText || '',
    workScope: next.workScope || '',
    preTaxAmount: Number(next.preTaxAmount) || 0,
    vatPercent: Number(next.vatPercent) || 0,
    contractNumber: next.contractNumber || '',
    installments: next.installments || [],
    bankAccountNumber: next.bankAccountNumber || '',
    bankName: next.bankName || '',
    bankAccountHolder: next.bankAccountHolder || '',
    startDate: next.startDate || '',
    endDate: next.endDate || '',
    warrantyMode: next.warrantyMode || 'NONE',
    warrantyRetentionPercent: next.warrantyRetentionPercent || 0,
    warrantyMonths: next.warrantyMonths || 0,
    termsNote: next.termsNote,
  };
}

function Field({
  label,
  value,
  editing,
  onChange,
  multiline,
}: {
  label: string;
  value: string;
  editing: boolean;
  onChange?: (value: string) => void;
  multiline?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="block text-xs font-semibold text-slate-500 mb-1">{label}</span>
      {editing ? (
        multiline ? (
          <textarea
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-slate-300 bg-amber-50 px-2 py-1.5 text-sm text-slate-900"
          />
        ) : (
          <input
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            className="w-full min-h-[36px] rounded-md border border-slate-300 bg-amber-50 px-2 py-1.5 text-sm text-slate-900"
          />
        )
      ) : (
        <span className="block text-sm font-semibold text-slate-900 break-words whitespace-pre-wrap">
          {value || '—'}
        </span>
      )}
    </label>
  );
}

function findingClass(level: DossierCheckFinding['level']): string {
  if (level === 'bad') return 'border-rose-300 bg-rose-50 text-rose-900';
  if (level === 'warn') return 'border-amber-300 bg-amber-50 text-amber-950';
  return 'border-emerald-300 bg-emerald-50 text-emerald-900';
}

export const VendorDossierWorkspace: React.FC<{
  project: Project;
  dossier: VendorDossierModel;
  currentUser: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
  canEditPo: boolean;
  canEditDntt: boolean;
  canUploadDocs: boolean;
  onSavePo?: (
    payload: UpsertPurchaseOrderPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveDntt?: (
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompletePo?: (poId: string) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApprovePoTier?: (
    poId: string,
    tier: 'PM' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteDntt?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveDnttTier?: (
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApproveDnttPrint?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturnDntt?: (
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmDnttPaid?: (
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; remainderPaymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; remainderPaymentRequest?: PaymentRequest };
  onCreateAdHocDntt?: (
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; paymentRequest?: PaymentRequest };
  onUploadDocs?: (
    po: PurchaseOrder,
    files: File[],
    slot: DossierDocSlot
  ) => Promise<void> | void;
  onCreatePo?: () => void;
  executiveActions?: React.ReactNode;
}> = ({
  project,
  dossier,
  currentUser,
  users = [],
  companyLogoUrl,
  canEditPo,
  canEditDntt,
  canUploadDocs,
  onSavePo,
  onSaveDntt,
  onCompletePo,
  onApprovePoTier,
  onCompleteDntt,
  onApproveDnttTier,
  onAccountantApproveDnttPrint,
  onAccountantReturnDntt,
  onConfirmDnttPaid,
  onCreateAdHocDntt,
  onUploadDocs,
  onCreatePo,
  executiveActions,
}) => {
  const po = dossier.po;
  const requests = useMemo(
    () =>
      (project.paymentRequests ?? [])
        .filter((req) => po && req.poId === po.id)
        .sort((a, b) => (a.installmentOrder || 0) - (b.installmentOrder || 0)),
    [project.paymentRequests, po]
  );
  const [rightPane, setRightPane] = useState<RightPane>('DNTT');
  const [phonePane, setPhonePane] = useState<'PO' | RightPane>('PO');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(requests[0]?.id ?? null);
  const [editingPo, setEditingPo] = useState(false);
  const [poDraft, setPoDraft] = useState<Partial<PurchaseOrder>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [dropOver, setDropOver] = useState<DossierDocSlot | null>(null);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkFindings, setCheckFindings] = useState<DossierCheckFinding[]>([]);

  useEffect(() => {
    setEditingPo(false);
    setPoDraft({});
    setMessage('');
    setCheckFindings([]);
    setSelectedRequestId(requests[0]?.id ?? null);
    setRightPane('DNTT');
    setPhonePane('PO');
  }, [dossier.rowKey, requests]);

  const selectedRequest = requests.find((req) => req.id === selectedRequestId) ?? requests[0];
  const poLocked = Boolean(po?.directorApproval) || po?.status === 'CANCELLED';

  const poValue = (key: keyof PurchaseOrder) =>
    String((editingPo ? poDraft[key] : po?.[key]) ?? po?.[key] ?? '');

  const savePo = async () => {
    if (!po || !onSavePo) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await onSavePo(
        payloadFromPo(po, {
          partnerName: String(poDraft.partnerName ?? po.partnerName),
          workScope: String(poDraft.workScope ?? po.workScope),
          preTaxAmount: Number(poDraft.preTaxAmount ?? po.preTaxAmount) || 0,
          vatPercent: Number(poDraft.vatPercent ?? po.vatPercent) || 0,
          contractNumber: String(poDraft.contractNumber ?? po.contractNumber ?? ''),
          bankAccountNumber: String(poDraft.bankAccountNumber ?? po.bankAccountNumber ?? ''),
          bankName: String(poDraft.bankName ?? po.bankName ?? ''),
          bankAccountHolder: String(poDraft.bankAccountHolder ?? po.bankAccountHolder ?? ''),
          startDate: String(poDraft.startDate ?? po.startDate ?? ''),
          endDate: String(poDraft.endDate ?? po.endDate ?? ''),
          partnerAttention: String(poDraft.partnerAttention ?? po.partnerAttention ?? ''),
          partnerMobile: String(poDraft.partnerMobile ?? po.partnerMobile ?? ''),
        })
      );
      if (!res.ok) {
        setMessage(res.error || 'Không lưu được PO.');
        return;
      }
      setEditingPo(false);
      setMessage('Đã lưu PO.');
    } finally {
      setBusy(false);
    }
  };

  const receiveFiles = async (slot: DossierDocSlot, files: File[]) => {
    if (!po || files.length === 0) return;
    setCheckBusy(true);
    setMessage('');
    try {
      const allFindings: DossierCheckFinding[] = [];
      for (const file of files) {
        const result = await checkVendorDossierFile({
          file,
          slot,
          po,
          dntt: selectedRequest,
          onProgress: setMessage,
        });
        allFindings.push(
          ...result.findings.map((item) => ({
            ...item,
            text: `${file.name}: ${item.text}`,
          }))
        );
      }
      setCheckFindings(allFindings);
      if (canUploadDocs && onUploadDocs) {
        await onUploadDocs(po, files, slot);
      }
      setMessage(
        allFindings.some((item) => item.level === 'bad')
          ? 'AI đã đọc file và thấy điểm lệch với PO hoặc ĐNTT.'
          : 'AI đã đọc file và đối chiếu với PO, ĐNTT.'
      );
    } finally {
      setCheckBusy(false);
    }
  };

  const poEditor = po ? (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3">
      <Field label="Số PO" value={po.poNumber} editing={false} />
      <Field label="Ngày PO" value={formatDateVN(po.poDate)} editing={false} />
      <Field
        label="Vendor"
        value={poValue('partnerName')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, partnerName: value }))}
      />
      <Field
        label="Người liên hệ"
        value={poValue('partnerAttention')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, partnerAttention: value }))}
      />
      <div className="sm:col-span-2">
        <Field
          label="Phạm vi công việc"
          value={poValue('workScope')}
          editing={editingPo}
          multiline
          onChange={(value) => setPoDraft((prev) => ({ ...prev, workScope: value }))}
        />
      </div>
      <Field
        label="Giá trị trước thuế"
        value={editingPo ? String(poDraft.preTaxAmount ?? po.preTaxAmount) : formatVND(po.preTaxAmount)}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, preTaxAmount: Number(value.replace(/[^\d]/g, '')) || 0 }))}
      />
      <Field
        label="VAT %"
        value={editingPo ? String(poDraft.vatPercent ?? po.vatPercent) : `${po.vatPercent}%`}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, vatPercent: Number(value.replace(/[^\d.]/g, '')) || 0 }))}
      />
      <Field
        label="Số hợp đồng"
        value={poValue('contractNumber')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, contractNumber: value }))}
      />
      <Field
        label="Số tài khoản"
        value={poValue('bankAccountNumber')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, bankAccountNumber: value }))}
      />
      <Field
        label="Ngân hàng"
        value={poValue('bankName')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, bankName: value }))}
      />
      <Field
        label="Chủ tài khoản"
        value={poValue('bankAccountHolder')}
        editing={editingPo}
        onChange={(value) => setPoDraft((prev) => ({ ...prev, bankAccountHolder: value }))}
      />
    </div>
  ) : null;

  const poSheet = (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 bg-white">
        <p className="text-sm font-extrabold text-slate-900">Phiếu PO</p>
        <div className="flex flex-wrap gap-2">
          {canEditPo && po && !poLocked && onSavePo && !editingPo && (
            <button
              type="button"
              onClick={() => {
                setPoDraft({
                  partnerName: po.partnerName,
                  workScope: po.workScope,
                  preTaxAmount: po.preTaxAmount,
                  vatPercent: po.vatPercent,
                  contractNumber: po.contractNumber,
                  bankAccountNumber: po.bankAccountNumber,
                  bankName: po.bankName,
                  bankAccountHolder: po.bankAccountHolder,
                  startDate: po.startDate,
                  endDate: po.endDate,
                  partnerAttention: po.partnerAttention,
                  partnerMobile: po.partnerMobile,
                });
                setEditingPo(true);
              }}
              className="hidden md:inline-flex min-h-[36px] px-3 items-center rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
            >
              Sửa trên tờ
            </button>
          )}
          {editingPo && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void savePo()}
                className="min-h-[36px] px-3 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => setEditingPo(false)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
              >
                Hủy
              </button>
            </>
          )}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
        {!po ? (
          <div className="p-4 space-y-2">
            <p className="text-sm text-slate-700">Chưa có PO cho vendor này.</p>
            {onCreatePo && (
              <button
                type="button"
                onClick={onCreatePo}
                className="hidden md:inline-flex min-h-[40px] px-3 items-center rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
              >
                Lập PO
              </button>
            )}
          </div>
        ) : editingPo ? (
          poEditor
        ) : (
          <ZoomableDocumentViewport label={`PO ${po.poNumber}`} baseWidthPx={820}>
            <PurchaseOrderPdfModal
              embedded
              project={project}
              po={po}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              canManage={canEditPo && !poLocked}
              onClose={() => undefined}
              onCompletePo={onCompletePo ? () => onCompletePo(po.id) : undefined}
              onApprovePoTier={onApprovePoTier ? (tier) => onApprovePoTier(po.id, tier) : undefined}
            />
          </ZoomableDocumentViewport>
        )}
      </div>
      {poLocked && po && (
        <p className="px-3 py-2 text-sm text-slate-600 bg-white border-t border-slate-200">
          PO đã duyệt. Muốn đổi giá trị thì dùng Điều chỉnh trên phiếu.
        </p>
      )}
    </div>
  );

  const dnttSheet = (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 bg-white">
        <p className="text-sm font-extrabold text-slate-900">Phiếu ĐNTT</p>
        {requests.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {requests.map((req) => (
              <button
                key={req.id}
                type="button"
                onClick={() => setSelectedRequestId(req.id)}
                className={`min-h-[32px] px-2.5 rounded-lg text-sm font-bold cursor-pointer ${
                  selectedRequest?.id === req.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800'
                }`}
              >
                {req.installmentLabel || req.requestNumber}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
        {!selectedRequest ? (
          <p className="p-4 text-sm text-slate-700">Chưa có phiếu ĐNTT cho PO này.</p>
        ) : (
          <ZoomableDocumentViewport
            label={`ĐNTT ${selectedRequest.installmentLabel || selectedRequest.requestNumber}`}
            baseWidthPx={820}
          >
            <PaymentRequestPdfModal
              embedded
              project={project}
              paymentRequest={selectedRequest}
              currentUser={currentUser}
              users={users}
              companyLogoUrl={companyLogoUrl}
              canEdit={canEditDntt}
              onClose={() => undefined}
              onSaveDetails={
                onSaveDntt ??
                (async () => ({ ok: false, error: 'Chưa kết nối hàm lưu ĐNTT.' }))
              }
              onCompleteRequest={
                onCompleteDntt ??
                (async () => ({ ok: false, error: 'Chưa kết nối hàm gửi ĐNTT.' }))
              }
              onAccountantApprovePrint={onAccountantApproveDnttPrint}
              onApproveDnttTier={onApproveDnttTier}
              onAccountantReturn={onAccountantReturnDntt}
              onConfirmPaid={
                onConfirmDnttPaid ??
                (async () => ({ ok: false, error: 'Chưa kết nối hàm xác nhận chi.' }))
              }
              siblingPaymentRequests={requests}
              onSelectSiblingRequest={setSelectedRequestId}
              onCreateAdHocPaymentRequest={onCreateAdHocDntt}
            />
          </ZoomableDocumentViewport>
        )}
      </div>
    </div>
  );

  const slotMeta: Record<
    Exclude<RightPane, 'DNTT'>,
    { slot: DossierDocSlot; title: string; empty: string; files: DossierDocFile[] }
  > = {
    CONTRACT: {
      slot: 'HD',
      title: 'Hợp đồng',
      empty: 'Chưa có file hợp đồng. Kéo thả file vào đây để AI đọc và đối chiếu.',
      files: dossier.docs.HD,
    },
    ADDENDUM: {
      slot: 'PLHD',
      title: 'Phụ lục',
      empty: 'Chưa có phụ lục. Kéo thả file vào đây để AI đọc và đối chiếu.',
      files: dossier.docs.PLHD,
    },
    PXK: {
      slot: 'PXK',
      title: 'Phiếu xuất kho',
      empty: 'Chưa có phiếu xuất kho. Kéo thả file vào đây để AI đọc và đối chiếu.',
      files: dossier.docs.PXK,
    },
    RECEIPT: {
      slot: 'RECEIPT',
      title: 'Biên lai',
      empty: 'Chưa có biên lai hoặc biên bản thanh lý. Kéo thả file vào đây để AI đọc và đối chiếu.',
      files: dossier.docs.TL,
    },
    ACCEPTANCE: {
      slot: 'NT',
      title: 'Nghiệm thu',
      empty: 'Chưa có biên bản nghiệm thu. Kéo thả file vào đây để AI đọc và đối chiếu.',
      files: dossier.docs.NT,
    },
  };

  const supportingSheet = (pane: Exclude<RightPane, 'DNTT'>) => {
    const meta = slotMeta[pane];
    return (
      <div className="flex flex-col min-h-0 h-full">
        <div className="px-3 py-2 border-b border-slate-200 bg-white">
          <p className="text-sm font-extrabold text-slate-900">{meta.title}</p>
        </div>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDropOver(meta.slot);
          }}
          onDragLeave={() => setDropOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDropOver(null);
            void receiveFiles(meta.slot, Array.from(e.dataTransfer.files || []));
          }}
          className={`flex-1 min-h-0 overflow-auto p-3 space-y-3 ${
            dropOver === meta.slot ? 'bg-blue-50' : 'bg-white'
          }`}
        >
          <div
            className={`rounded-xl border border-dashed px-3 py-4 ${
              dropOver === meta.slot ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50'
            }`}
          >
            <p className="text-sm font-bold text-slate-900">Kéo thả {meta.title.toLowerCase()} vào đây</p>
            <p className="text-sm text-slate-700 mt-1">
              AI đọc file rồi đối chiếu tên bên bán, MST, số HĐ, số tiền và tài khoản với PO và ĐNTT đang mở.
            </p>
            <label className="mt-2 inline-flex items-center gap-2 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-800 cursor-pointer">
              {checkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              <span>{checkBusy ? 'Đang đọc...' : 'Chọn file'}</span>
              <input
                type="file"
                multiple
                accept=".pdf,image/*,.doc,.docx,.xls,.xlsx"
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  e.currentTarget.value = '';
                  void receiveFiles(meta.slot, picked);
                }}
              />
            </label>
          </div>
          {meta.files.length === 0 ? (
            <p className="text-sm text-slate-600">{meta.empty}</p>
          ) : (
            <ul className="space-y-1">
              {meta.files.map((file) => (
                <li key={`${file.fileName}-${file.fileUrl}`}>
                  <a
                    href={file.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-blue-700 hover:underline break-words"
                  >
                    {file.fileName}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {checkFindings.length > 0 && (
            <div className="space-y-1.5">
              {checkFindings.map((item, idx) => (
                <p
                  key={`${item.text}-${idx}`}
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold ${findingClass(item.level)}`}
                >
                  {item.text}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const rightBody = rightPane === 'DNTT' ? dnttSheet : supportingSheet(rightPane);
  const phoneBody = phonePane === 'PO' ? poSheet : phonePane === 'DNTT' ? dnttSheet : supportingSheet(phonePane);

  const compareAmount = selectedRequest
    ? selectedRequest.actualPaymentAmount || selectedRequest.requestedAmount || 0
    : 0;

  const alertBits: Array<{ text: string; tone: 'rose' | 'amber' }> = [];
  if (dossier.needsMyAction) {
    alertBits.push({
      text: dossier.nextActionLabel || dossier.waitingLabel || 'Cần xử lý',
      tone: 'amber',
    });
  }
  if (dossier.deliveryStatus === 'OVERDUE') alertBits.push({ text: 'Trễ giao', tone: 'rose' });
  if (dossier.deliveryStatus === 'SOON') alertBits.push({ text: 'Sắp đến hạn giao', tone: 'amber' });
  if (dossier.missingRequiredDocs) alertBits.push({ text: 'Thiếu hồ sơ', tone: 'amber' });

  const paneButtons: Array<[RightPane, string]> = [
    ['DNTT', 'ĐNTT'],
    ['CONTRACT', 'Hợp đồng'],
    ['ADDENDUM', 'Phụ lục'],
    ['PXK', 'Phiếu xuất kho'],
    ['RECEIPT', 'Biên lai'],
    ['ACCEPTANCE', 'Nghiệm thu'],
  ];

  return (
    <section data-testid="vendor-dossier-workspace" className="min-w-0 h-full flex flex-col gap-2">
      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 space-y-1.5 shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-slate-950 break-words">{dossier.vendorName}</h3>
            <p className="text-sm text-slate-700 break-words">{dossier.scopeSummary}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {alertBits.map((bit) => (
              <span
                key={bit.text}
                className={`px-2 py-1 rounded-md text-xs font-extrabold ${
                  bit.tone === 'rose' ? 'bg-rose-600 text-white' : 'bg-amber-500 text-slate-950'
                }`}
              >
                {bit.text}
              </span>
            ))}
          </div>
        </div>
        <p className="text-sm text-slate-800 break-words">
          Đề xuất: <span className="font-bold">{dossier.custody.proposedByName}</span>
          {dossier.custody.proposedByRoleLabel ? ` · ${dossier.custody.proposedByRoleLabel}` : ''}
          {dossier.custody.poCreatedByName ? ` · Lập PO: ${dossier.custody.poCreatedByName}` : ''}
          {' · '}Hồ sơ đang ở:{' '}
          <span className="font-extrabold">
            {dossier.custody.currentHolderRoleLabel || '—'}
            {dossier.custody.currentHolderName ? ` · ${dossier.custody.currentHolderName}` : ''}
          </span>
          {' · '}
          {dossier.custody.currentStageLabel}
        </p>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <p className="text-xs text-slate-500">Giá trị PO</p>
            <p className="text-sm font-extrabold tabular-nums">{formatVND(dossier.grossTotal)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">ĐNTT đang xem</p>
            <p className="text-sm font-extrabold tabular-nums">{formatVND(compareAmount)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Còn lại</p>
            <p className="text-sm font-extrabold tabular-nums">{formatVND(dossier.remainingAmount)}</p>
          </div>
        </div>
        {executiveActions}
        {message && <p className="text-sm font-semibold text-slate-800">{message}</p>}
        <p className="md:hidden text-sm text-slate-600">Trên điện thoại xem từng tờ. Sửa PO làm trên máy tính.</p>
      </div>

      <div className="md:hidden flex flex-wrap gap-1.5 shrink-0">
        {([['PO', 'PO'], ...paneButtons] as Array<[ 'PO' | RightPane, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setPhonePane(id);
              if (id !== 'PO') setRightPane(id);
            }}
            className={`min-h-[40px] px-3 rounded-lg text-sm font-bold cursor-pointer ${
              phonePane === id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="hidden md:grid md:grid-cols-2 gap-2 items-stretch flex-1 min-h-[62vh]">
        <div className="rounded-xl border border-slate-200 bg-white min-w-0 min-h-0 overflow-hidden">{poSheet}</div>
        <div className="rounded-xl border border-slate-200 bg-white min-w-0 min-h-0 overflow-hidden flex flex-col">
          <div className="flex flex-wrap gap-1.5 p-2 border-b border-slate-200 shrink-0">
            {paneButtons.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRightPane(id)}
                className={`min-h-[36px] px-2.5 rounded-lg text-sm font-bold cursor-pointer ${
                  rightPane === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex-1 min-h-0">{rightBody}</div>
        </div>
      </div>

      <div className="md:hidden rounded-xl border border-slate-200 bg-white min-h-[60vh] overflow-hidden">
        {phoneBody}
      </div>
    </section>
  );
};
