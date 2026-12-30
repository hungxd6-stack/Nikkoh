import React, { useEffect, useMemo, useState } from 'react';
import type { PaymentRequest, Project, PurchaseOrder } from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import type { UpsertPurchaseOrderPayload } from '../../utils/purchaseOrders';
import type { UpsertPaymentRequestPayload } from '../../utils/paymentRequests';
import type { PoWorkflowCustody } from '../../utils/poWorkflowCustody';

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
  po?: PurchaseOrder;
  docs: {
    HD: DossierDocFile[];
    PLHD: DossierDocFile[];
    NT: DossierDocFile[];
    TL: DossierDocFile[];
  };
};

type RightPane = 'DNTT' | 'CONTRACT' | 'ACCEPTANCE' | 'RECEIPT';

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

export const VendorDossierWorkspace: React.FC<{
  project: Project;
  dossier: VendorDossierModel;
  canEditPo: boolean;
  canEditDntt: boolean;
  onSavePo?: (
    payload: UpsertPurchaseOrderPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveDntt?: (
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenFull: (mode: 'PO' | 'DNTT' | 'CONTRACT', poId: string) => void;
  onCreatePo?: () => void;
  executiveActions?: React.ReactNode;
}> = ({
  project,
  dossier,
  canEditPo,
  canEditDntt,
  onSavePo,
  onSaveDntt,
  onOpenFull,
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
  const [editingDntt, setEditingDntt] = useState(false);
  const [poDraft, setPoDraft] = useState<Partial<PurchaseOrder>>({});
  const [dnttDraft, setDnttDraft] = useState<Partial<PaymentRequest>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    setEditingPo(false);
    setEditingDntt(false);
    setPoDraft({});
    setDnttDraft({});
    setMessage('');
    setSelectedRequestId(requests[0]?.id ?? null);
    setRightPane('DNTT');
    setPhonePane('PO');
  }, [dossier.rowKey, requests]);

  const selectedRequest = requests.find((req) => req.id === selectedRequestId) ?? requests[0];
  const poLocked = Boolean(po?.directorApproval) || po?.status === 'CANCELLED';
  const dnttLocked =
    !selectedRequest ||
    selectedRequest.status === 'PAID' ||
    Boolean(selectedRequest.directorApproval);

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

  const saveDntt = async () => {
    if (!selectedRequest || !onSaveDntt) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await onSaveDntt(selectedRequest.id, {
        requestedAmount: Number(dnttDraft.requestedAmount ?? selectedRequest.requestedAmount) || 0,
        actualPaymentAmount:
          Number(dnttDraft.actualPaymentAmount ?? selectedRequest.actualPaymentAmount) || 0,
        bankAccountNumber: String(dnttDraft.bankAccountNumber ?? selectedRequest.bankAccountNumber ?? ''),
        beneficiaryName: String(dnttDraft.beneficiaryName ?? selectedRequest.beneficiaryName ?? ''),
        bankName: String(dnttDraft.bankName ?? selectedRequest.bankName ?? ''),
        note: String(dnttDraft.note ?? selectedRequest.note ?? ''),
        contractNumber: String(dnttDraft.contractNumber ?? selectedRequest.contractNumber ?? ''),
      });
      if (!res.ok) {
        setMessage(res.error || 'Không lưu được ĐNTT.');
        return;
      }
      setEditingDntt(false);
      setMessage('Đã lưu ĐNTT.');
    } finally {
      setBusy(false);
    }
  };

  const poSheet = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-extrabold text-slate-900">PO</p>
        <div className="flex flex-wrap gap-2">
          {po && (
            <button
              type="button"
              onClick={() => onOpenFull('PO', po.id)}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-800 cursor-pointer"
            >
              Mở phiếu PO
            </button>
          )}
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
      {!po ? (
        <div className="space-y-2">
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
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
          <Field
            label="Bắt đầu"
            value={editingPo ? poValue('startDate') : formatDateVN(po.startDate)}
            editing={editingPo}
            onChange={(value) => setPoDraft((prev) => ({ ...prev, startDate: value }))}
          />
          <Field
            label="Kết thúc"
            value={editingPo ? poValue('endDate') : formatDateVN(po.endDate)}
            editing={editingPo}
            onChange={(value) => setPoDraft((prev) => ({ ...prev, endDate: value }))}
          />
        </div>
      )}
      {poLocked && po && (
        <p className="text-sm text-slate-600">PO đã duyệt. Muốn đổi giá trị thì mở phiếu và dùng Điều chỉnh.</p>
      )}
    </div>
  );

  const dnttSheet = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-extrabold text-slate-900">ĐNTT</p>
        <div className="flex flex-wrap gap-2">
          {po && selectedRequest && (
            <button
              type="button"
              onClick={() => onOpenFull('DNTT', po.id)}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-800 cursor-pointer"
            >
              Mở phiếu ĐNTT
            </button>
          )}
          {canEditDntt && selectedRequest && !dnttLocked && onSaveDntt && !editingDntt && (
            <button
              type="button"
              onClick={() => {
                setDnttDraft({
                  requestedAmount: selectedRequest.requestedAmount,
                  actualPaymentAmount: selectedRequest.actualPaymentAmount,
                  bankAccountNumber: selectedRequest.bankAccountNumber,
                  beneficiaryName: selectedRequest.beneficiaryName,
                  bankName: selectedRequest.bankName,
                  note: selectedRequest.note,
                  contractNumber: selectedRequest.contractNumber,
                });
                setEditingDntt(true);
              }}
              className="hidden md:inline-flex min-h-[36px] px-3 items-center rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
            >
              Sửa trên tờ
            </button>
          )}
          {editingDntt && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveDntt()}
                className="min-h-[36px] px-3 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => setEditingDntt(false)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
              >
                Hủy
              </button>
            </>
          )}
        </div>
      </div>
      {requests.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {requests.map((req) => (
            <button
              key={req.id}
              type="button"
              onClick={() => {
                setSelectedRequestId(req.id);
                setEditingDntt(false);
              }}
              className={`min-h-[36px] px-2.5 rounded-lg text-sm font-bold cursor-pointer ${
                selectedRequest?.id === req.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800'
              }`}
            >
              {req.installmentLabel || req.requestNumber}
            </button>
          ))}
        </div>
      )}
      {!selectedRequest ? (
        <p className="text-sm text-slate-700">Chưa có phiếu ĐNTT. Mở hồ sơ để lập khi PO đã sẵn sàng.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Đợt" value={selectedRequest.installmentLabel || selectedRequest.requestNumber} editing={false} />
          <Field label="Trạng thái" value={selectedRequest.status} editing={false} />
          <Field
            label="Số tiền đề nghị"
            value={
              editingDntt
                ? String(dnttDraft.requestedAmount ?? selectedRequest.requestedAmount)
                : formatVND(selectedRequest.requestedAmount)
            }
            editing={editingDntt}
            onChange={(value) =>
              setDnttDraft((prev) => ({ ...prev, requestedAmount: Number(value.replace(/[^\d]/g, '')) || 0 }))
            }
          />
          <Field
            label="Số tiền lần này"
            value={
              editingDntt
                ? String(dnttDraft.actualPaymentAmount ?? selectedRequest.actualPaymentAmount)
                : formatVND(selectedRequest.actualPaymentAmount || selectedRequest.requestedAmount)
            }
            editing={editingDntt}
            onChange={(value) =>
              setDnttDraft((prev) => ({
                ...prev,
                actualPaymentAmount: Number(value.replace(/[^\d]/g, '')) || 0,
              }))
            }
          />
          <Field
            label="Căn cứ hợp đồng"
            value={editingDntt ? String(dnttDraft.contractNumber ?? selectedRequest.contractNumber) : selectedRequest.contractNumber}
            editing={editingDntt}
            onChange={(value) => setDnttDraft((prev) => ({ ...prev, contractNumber: value }))}
          />
          <Field
            label="Người nhận"
            value={editingDntt ? String(dnttDraft.beneficiaryName ?? selectedRequest.beneficiaryName) : selectedRequest.beneficiaryName}
            editing={editingDntt}
            onChange={(value) => setDnttDraft((prev) => ({ ...prev, beneficiaryName: value }))}
          />
          <Field
            label="Số tài khoản"
            value={editingDntt ? String(dnttDraft.bankAccountNumber ?? selectedRequest.bankAccountNumber) : selectedRequest.bankAccountNumber}
            editing={editingDntt}
            onChange={(value) => setDnttDraft((prev) => ({ ...prev, bankAccountNumber: value }))}
          />
          <Field
            label="Ngân hàng"
            value={editingDntt ? String(dnttDraft.bankName ?? selectedRequest.bankName) : selectedRequest.bankName}
            editing={editingDntt}
            onChange={(value) => setDnttDraft((prev) => ({ ...prev, bankName: value }))}
          />
          <div className="sm:col-span-2">
            <Field
              label="Ghi chú"
              value={editingDntt ? String(dnttDraft.note ?? selectedRequest.note) : selectedRequest.note}
              editing={editingDntt}
              multiline
              onChange={(value) => setDnttDraft((prev) => ({ ...prev, note: value }))}
            />
          </div>
          <p className="sm:col-span-2 text-sm text-slate-700">
            Ký: Purchasing {selectedRequest.requesterSignature ? 'đã ký' : 'chưa ký'}
            {' · '}Kế toán {selectedRequest.accountantApproval ? 'đã ký' : 'chưa ký'}
            {' · '}PM {selectedRequest.technicalApproval ? 'đã ký' : 'chưa ký'}
            {' · '}Giám đốc {selectedRequest.directorApproval ? 'đã duyệt' : 'chưa duyệt'}
          </p>
        </div>
      )}
    </div>
  );

  const fileList = (files: DossierDocFile[], empty: string) =>
    files.length === 0 ? (
      <p className="text-sm text-slate-600">{empty}</p>
    ) : (
      <ul className="space-y-1">
        {files.map((file) => (
          <li key={`${file.fileName}-${file.fileUrl}`}>
            <a href={file.fileUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-blue-700 hover:underline break-words">
              {file.fileName}
            </a>
          </li>
        ))}
      </ul>
    );

  const rightBody =
    rightPane === 'DNTT' ? (
      dnttSheet
    ) : rightPane === 'CONTRACT' ? (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-slate-900">Hợp đồng</p>
          {po && (
            <button type="button" onClick={() => onOpenFull('CONTRACT', po.id)} className="text-sm font-bold text-blue-700 cursor-pointer">
              Mở hợp đồng
            </button>
          )}
        </div>
        {fileList([...dossier.docs.HD, ...dossier.docs.PLHD], 'Chưa có file hợp đồng hoặc phụ lục.')}
      </div>
    ) : rightPane === 'ACCEPTANCE' ? (
      <div className="space-y-2">
        <p className="text-sm font-extrabold text-slate-900">Nghiệm thu</p>
        {fileList(dossier.docs.NT, 'Chưa có biên bản nghiệm thu.')}
      </div>
    ) : (
      <div className="space-y-2">
        <p className="text-sm font-extrabold text-slate-900">Thanh lý và biên lai</p>
        {fileList(dossier.docs.TL, 'Chưa có biên bản thanh lý.')}
        {selectedRequest?.status === 'PAID' && (
          <p className="text-sm text-slate-700">ĐNTT đã thanh toán{selectedRequest.paidDate ? ` ngày ${formatDateVN(selectedRequest.paidDate)}` : ''}.</p>
        )}
      </div>
    );

  const compareAmount = selectedRequest
    ? (selectedRequest.actualPaymentAmount || selectedRequest.requestedAmount || 0)
    : 0;

  return (
    <section data-testid="vendor-dossier-workspace" className="min-w-0 space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 space-y-2">
        <h3 className="text-xl font-extrabold text-slate-950 break-words">{dossier.vendorName}</h3>
        <p className="text-sm text-slate-700 break-words">{dossier.scopeSummary}</p>
        <p className="text-sm text-slate-800 break-words">
          Đề xuất: <span className="font-bold">{dossier.custody.proposedByName}</span>
          {dossier.custody.proposedByRoleLabel ? ` · ${dossier.custody.proposedByRoleLabel}` : ''}
          {dossier.custody.poCreatedByName ? ` · Lập PO: ${dossier.custody.poCreatedByName}` : ''}
        </p>
        <p className="text-sm text-slate-900 break-words">
          Hồ sơ đang ở:{' '}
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
        <p className="md:hidden text-sm text-slate-600">Trên điện thoại xem từng tờ. Sửa PO và ĐNTT làm trên máy tính.</p>
      </div>

      <div className="md:hidden flex flex-wrap gap-1.5">
        {([
          ['PO', 'PO'],
          ['DNTT', 'ĐNTT'],
          ['CONTRACT', 'Hợp đồng'],
          ['ACCEPTANCE', 'Nghiệm thu'],
          ['RECEIPT', 'Biên lai'],
        ] as const).map(([id, label]) => (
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

      <div className="hidden md:grid md:grid-cols-2 gap-3 items-start">
        <div className="rounded-xl border border-slate-200 bg-white p-4 min-w-0">{poSheet}</div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 min-w-0 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {([
              ['DNTT', 'ĐNTT'],
              ['CONTRACT', 'Hợp đồng'],
              ['ACCEPTANCE', 'Nghiệm thu'],
              ['RECEIPT', 'Biên lai'],
            ] as const).map(([id, label]) => (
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
          {rightBody}
        </div>
      </div>

      <div className="md:hidden rounded-xl border border-slate-200 bg-white p-4">
        {phonePane === 'PO' ? poSheet : rightBody}
      </div>
    </section>
  );
};
