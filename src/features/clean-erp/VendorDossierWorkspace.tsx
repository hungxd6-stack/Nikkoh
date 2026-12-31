import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type { PaymentRequest, Project, PurchaseOrder, UserAccount } from '../../types/nikkoh';
import { formatDateVN, formatVND } from '../../utils/formatters';
import type { UpsertPurchaseOrderPayload } from '../../utils/purchaseOrders';
import {
  computeInlineAddendumAmounts,
  suggestNextInlineAddendumNumbers,
  type InlineAddendumUpsertPayload,
} from '../../utils/poInlineAddendums';
import { COMPANY_LEGAL_NAME } from '../../utils/companyInfo';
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
import { LinkedContractModal } from '../../components/LinkedContractModal';
import { ZoomableDocumentViewport } from '../../components/ZoomableDocumentViewport';
import type { HdgktgContractData, HdtcContractData } from '../../types/nikkoh';
import { formatDnttTabLabel } from '../../utils/poWorkbookSheets';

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
  missingDocLabels?: string[];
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
    laborTotalNet: typeof next.laborTotalNet === 'number' ? next.laborTotalNet : undefined,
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
  onSaveContract?: (
    poId: string,
    updates: {
      contractNumber?: string;
      hdtcData?: HdtcContractData;
      hdgktgData?: HdgktgContractData;
      contractCustomText?: string;
      contractBaselineText?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteContract?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSaveAddendum?: (
    poId: string,
    payload: InlineAddendumUpsertPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCreatePo?: () => void;
  executiveActions?: React.ReactNode;
  poSheets?: Array<{ id: string; label: string }>;
  activePoSheetId?: string;
  onSelectPoSheet?: (sheetId: string) => void;
  leftSheet?: 'PO' | 'ADDENDUM';
  activePaymentRequestId?: string | null;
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
  onSaveContract,
  onCompleteContract,
  onSaveAddendum,
  onCreatePo,
  executiveActions,
  poSheets,
  activePoSheetId,
  onSelectPoSheet,
  leftSheet = 'PO',
  activePaymentRequestId,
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
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    activePaymentRequestId ?? requests[0]?.id ?? null
  );
  const [draftingContract, setDraftingContract] = useState(false);
  const [draftingAddendum, setDraftingAddendum] = useState(false);
  const [addendumEditing, setAddendumEditing] = useState(false);
  const [addendumSaving, setAddendumSaving] = useState(false);
  const [addendumDraft, setAddendumDraft] = useState({
    workScope: '',
    preTaxAmount: 0,
    vatPercent: 8,
    note: '',
  });
  const [message, setMessage] = useState('');
  const [dropOver, setDropOver] = useState<DossierDocSlot | null>(null);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkFindings, setCheckFindings] = useState<DossierCheckFinding[]>([]);

  useEffect(() => {
    setDraftingContract(false);
    setDraftingAddendum(false);
    setAddendumEditing(false);
    setMessage('');
    setCheckFindings([]);
    setSelectedRequestId(activePaymentRequestId ?? requests[0]?.id ?? null);
    setRightPane('DNTT');
    setPhonePane('PO');
  }, [dossier.rowKey, activePaymentRequestId]);

  useEffect(() => {
    if (activePaymentRequestId) setSelectedRequestId(activePaymentRequestId);
  }, [activePaymentRequestId]);

  useEffect(() => {
    if (leftSheet === 'ADDENDUM') {
      setPhonePane('ADDENDUM');
      const addendumId = activePoSheetId?.startsWith('addendum:')
        ? activePoSheetId.split(':')[2]
        : null;
      const addendum = (po?.inlineAddendums ?? []).find((item) => item.id === addendumId);
      if (addendum) {
        setAddendumDraft({
          workScope: addendum.workScope || '',
          preTaxAmount: addendum.preTaxAmount || 0,
          vatPercent: addendum.vatPercent ?? 8,
          note: addendum.note || '',
        });
        setDraftingAddendum(true);
        setAddendumEditing(false);
      }
      return;
    }
    setDraftingAddendum(false);
    setAddendumEditing(false);
  }, [leftSheet, activePoSheetId, po]);

  const selectedRequest =
    requests.find((req) => req.id === selectedRequestId) ??
    requests.find((req) => req.id === activePaymentRequestId) ??
    requests[0];
  const poLocked = Boolean(po?.directorApproval) || po?.status === 'CANCELLED';
  const contractPo = useMemo(() => {
    if (!po) return undefined;
    if (!selectedRequest) return po;
    return {
      ...po,
      contractNumber: po.contractNumber || selectedRequest.contractNumber || po.contractNumber,
      bankAccountNumber: po.bankAccountNumber || selectedRequest.bankAccountNumber,
      bankName: po.bankName || selectedRequest.bankName,
      bankAccountHolder: po.bankAccountHolder || selectedRequest.beneficiaryName,
    };
  }, [po, selectedRequest]);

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

  const excelTabClass = (active: boolean) =>
    `min-h-[36px] px-3 rounded-t-md text-sm font-bold whitespace-nowrap cursor-pointer border border-b-0 ${
      active
        ? 'bg-white text-slate-950 border-slate-400'
        : 'bg-slate-100 text-slate-700 border-transparent hover:bg-white'
    }`;

  const poSheetTabs = poSheets && poSheets.length > 0 && (
    <div
      data-testid="po-excel-sheet-tabs"
      className="flex gap-1 overflow-x-auto px-2 pt-2 bg-slate-200 border-b border-slate-300"
    >
      {poSheets.map((sheet) => (
        <button
          key={sheet.id}
          type="button"
          data-testid={`po-excel-tab-${sheet.label}`}
          onClick={() => onSelectPoSheet?.(sheet.id)}
          className={excelTabClass(sheet.id === activePoSheetId)}
        >
          {sheet.label}
        </button>
      ))}
    </div>
  );

  const poSheet = (
    <div className="flex flex-col min-h-0 h-full">
      {poSheetTabs}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 bg-white">
        <p className="text-sm font-extrabold text-slate-900">Tình trạng hồ sơ</p>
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
        ) : (
          <ZoomableDocumentViewport label={`PO ${po.poNumber}`} baseWidthPx={820} hideControls wheelZoom>
            <PurchaseOrderPdfModal
              key={po.id}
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
              onSaveSheet={
                onSavePo
                  ? (patch) => onSavePo(payloadFromPo(po, patch))
                  : undefined
              }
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

  const startAddendumDraft = (prefill?: {
    deltaGross?: number;
    workScope?: string;
    note?: string;
  }) => {
    if (!po) return;
    const dnttAmount = selectedRequest
      ? selectedRequest.actualPaymentAmount || selectedRequest.requestedAmount || 0
      : 0;
    const vatPercent = po.vatPercent || 0;
    const deltaGross = typeof prefill?.deltaGross === 'number' ? prefill.deltaGross : null;
    const preTaxFromDelta =
      deltaGross !== null
        ? Math.round(deltaGross / Math.max(0.01, 1 + vatPercent / 100))
        : null;
    setAddendumDraft({
      workScope:
        prefill?.workScope ||
        selectedRequest?.note ||
        po.workScope ||
        'Điều chỉnh phạm vi / giá trị theo PO và ĐNTT đang mở',
      preTaxAmount: preTaxFromDelta ?? (po.preTaxAmount || dnttAmount),
      vatPercent,
      note:
        prefill?.note ||
        (selectedRequest
          ? `Căn cứ ĐNTT ${selectedRequest.requestNumber} · ${selectedRequest.installmentLabel || ''}`.trim()
          : `Căn cứ PO ${po.poNumber}`),
    });
    setRightPane('ADDENDUM');
    setPhonePane('ADDENDUM');
    setAddendumEditing(true);
    setDraftingAddendum(true);
  };

  const dnttSheet = (
    <div className="flex flex-col min-h-0 h-full">
      {requests.length > 0 && (
        <div
          data-testid="dntt-excel-sheet-tabs"
          className="flex gap-1 overflow-x-auto px-2 pt-2 bg-slate-200 border-b border-slate-300"
        >
          {requests.map((req) => (
            <button
              key={req.id}
              type="button"
              data-testid={`dntt-excel-tab-${formatDnttTabLabel(req)}`}
              onClick={() => setSelectedRequestId(req.id)}
              className={excelTabClass(selectedRequest?.id === req.id)}
            >
              {formatDnttTabLabel(req)}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 bg-white">
        <p className="text-sm font-extrabold text-slate-900">Các thông tin về ĐNTT</p>
      </div>
      <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
        {!selectedRequest ? (
          <p className="p-4 text-sm text-slate-700">Chưa có phiếu ĐNTT cho PO này.</p>
        ) : (
          <ZoomableDocumentViewport
            label={`ĐNTT ${selectedRequest.installmentLabel || selectedRequest.requestNumber}`}
            baseWidthPx={820}
            hideControls
            wheelZoom
          >
            <PaymentRequestPdfModal
              key={selectedRequest.id}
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
              onOpenAddendumDraft={startAddendumDraft}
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

  const contractDraftSheet = () => {
    if (!po || !contractPo) return null;
    const isLabor = po.partnerType === 'LABOR';
    return (
      <div className="flex flex-col min-h-0 h-full">
        <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-slate-900">
            {isLabor ? 'Soạn thảo HĐ giao khoán trọn gói' : 'Soạn thảo hợp đồng'}
          </p>
          <button
            type="button"
            onClick={() => setDraftingContract(false)}
            className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
          >
            Đóng soạn thảo
          </button>
        </div>
        {isLabor && (
          <p className="px-3 py-2 text-sm font-semibold text-amber-950 bg-amber-50 border-b border-amber-200">
            PO tổ thợ: Purchasing bắt buộc lập Hợp đồng giao khoán trọn gói. Thợ không tự soạn được.
          </p>
        )}
        <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
          <ZoomableDocumentViewport
            label={`Hợp đồng ${po.poNumber}`}
            baseWidthPx={820}
            hideControls
            wheelZoom
          >
            <LinkedContractModal
              embedded
              defaultEditMode
              project={project}
              po={contractPo}
              currentUser={currentUser}
              canManage={canEditPo || currentUser.role === 'SUPER_ADMIN' || currentUser.role === 'PURCHASING'}
              onClose={() => setDraftingContract(false)}
              onSaveContract={async (updates) => {
                if (!onSaveContract) return { ok: false, error: 'Chưa kết nối hàm lưu hợp đồng.' };
                return onSaveContract(po.id, updates);
              }}
              onCompleteContract={async () => {
                if (!onCompleteContract) return { ok: false, error: 'Chưa kết nối hàm gửi hợp đồng.' };
                return onCompleteContract(po.id);
              }}
            />
          </ZoomableDocumentViewport>
        </div>
      </div>
    );
  };

  const addendumDraftSheet = () => {
    if (!po) return null;
    const numbers = suggestNextInlineAddendumNumbers(po);
    const amounts = computeInlineAddendumAmounts(
      addendumDraft.preTaxAmount,
      addendumDraft.vatPercent,
      po.partnerType
    );
    const bankAccount = po.bankAccountNumber || selectedRequest?.bankAccountNumber || '—';
    const bankName = po.bankName || selectedRequest?.bankName || '';
    const holder = po.bankAccountHolder || selectedRequest?.beneficiaryName || po.partnerName;
    return (
      <div className="flex flex-col min-h-0 h-full">
        <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-slate-900">Soạn thảo phụ lục</p>
          <div className="flex flex-wrap gap-2">
            {!addendumEditing ? (
              <button
                type="button"
                onClick={() => setAddendumEditing(true)}
                className="min-h-[36px] px-3 rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
              >
                Sửa
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={addendumSaving}
                  onClick={async () => {
                    if (!onSaveAddendum) {
                      setMessage('Chưa kết nối hàm lưu phụ lục.');
                      return;
                    }
                    setAddendumSaving(true);
                    const res = await onSaveAddendum(po.id, {
                      workScope: addendumDraft.workScope,
                      preTaxAmount: addendumDraft.preTaxAmount,
                      vatPercent: addendumDraft.vatPercent,
                      note: addendumDraft.note,
                      contractAddendumNumber: numbers.contractAddendumNumber,
                      addendumPoNumber: numbers.addendumPoNumber,
                    });
                    setAddendumSaving(false);
                    if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                      setMessage(res.error || 'Không lưu được phụ lục.');
                      return;
                    }
                    setAddendumEditing(false);
                    setMessage('Đã lưu phụ lục từ mẫu, điền theo PO và ĐNTT.');
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                >
                  {addendumSaving ? 'Đang lưu...' : 'Lưu'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddendumEditing(false)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
                >
                  Hủy
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setDraftingAddendum(false);
                setAddendumEditing(false);
              }}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-sm font-bold cursor-pointer"
            >
              Đóng soạn thảo
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-slate-100">
          <ZoomableDocumentViewport
            label={`Phụ lục ${po.poNumber}`}
            baseWidthPx={820}
            hideControls
            wheelZoom
          >
            <article className="bg-white text-slate-950 px-8 py-8 shadow-sm" style={{ width: 820, minHeight: 1100 }}>
              <p className="text-center text-xs font-bold uppercase tracking-wide">{COMPANY_LEGAL_NAME}</p>
              <h2 className="mt-3 text-center text-xl font-extrabold uppercase">Phụ lục hợp đồng</h2>
              <p className="mt-1 text-center text-sm font-semibold">{numbers.contractAddendumNumber}</p>
              <div className="mt-6 space-y-2 text-sm leading-6">
                <p>
                  Căn cứ Hợp đồng số <strong>{po.contractNumber || selectedRequest?.contractNumber || '—'}</strong>
                  {' '}và PO <strong>{po.poNumber}</strong>.
                </p>
                <p>
                  Bên A: <strong>{COMPANY_LEGAL_NAME}</strong>
                </p>
                <p>
                  Bên B: <strong>{po.partnerName}</strong>
                  {po.partnerTaxCode ? ` · MST ${po.partnerTaxCode}` : ''}
                </p>
                <p>
                  ĐNTT đối chiếu:{' '}
                  <strong>
                    {selectedRequest
                      ? `${selectedRequest.requestNumber} · ${formatVND(selectedRequest.actualPaymentAmount || selectedRequest.requestedAmount || 0)}`
                      : 'Chưa có ĐNTT'}
                  </strong>
                </p>
                <p>
                  Tài khoản nhận tiền: <strong>{bankAccount}</strong>
                  {bankName ? ` tại ${bankName}` : ''} · {holder}
                </p>
                <div>
                  <p className="font-bold">Nội dung phụ lục</p>
                  {addendumEditing ? (
                    <textarea
                      value={addendumDraft.workScope}
                      onChange={(e) => setAddendumDraft((prev) => ({ ...prev, workScope: e.target.value }))}
                      rows={4}
                      className="mt-1 w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-sm"
                    />
                  ) : (
                    <p className="whitespace-pre-wrap">{addendumDraft.workScope || '—'}</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="font-bold">Giá trị trước thuế</span>
                    {addendumEditing ? (
                      <input
                        value={String(addendumDraft.preTaxAmount)}
                        onChange={(e) =>
                          setAddendumDraft((prev) => ({
                            ...prev,
                            preTaxAmount: Number(e.target.value.replace(/[^\d-]/g, '')) || 0,
                          }))
                        }
                        className="mt-1 w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-sm"
                      />
                    ) : (
                      <p>{formatVND(addendumDraft.preTaxAmount)}</p>
                    )}
                  </label>
                  <label className="block">
                    <span className="font-bold">VAT %</span>
                    {addendumEditing ? (
                      <input
                        value={String(addendumDraft.vatPercent)}
                        onChange={(e) =>
                          setAddendumDraft((prev) => ({
                            ...prev,
                            vatPercent: Number(e.target.value.replace(/[^\d.]/g, '')) || 0,
                          }))
                        }
                        className="mt-1 w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-sm"
                      />
                    ) : (
                      <p>{addendumDraft.vatPercent}%</p>
                    )}
                  </label>
                </div>
                <p>
                  Tổng giá trị phụ lục: <strong>{formatVND(amounts.totalAmount)}</strong>
                </p>
                <div>
                  <p className="font-bold">Ghi chú</p>
                  {addendumEditing ? (
                    <textarea
                      value={addendumDraft.note}
                      onChange={(e) => setAddendumDraft((prev) => ({ ...prev, note: e.target.value }))}
                      rows={2}
                      className="mt-1 w-full rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-sm"
                    />
                  ) : (
                    <p className="whitespace-pre-wrap">{addendumDraft.note || '—'}</p>
                  )}
                </div>
              </div>
            </article>
          </ZoomableDocumentViewport>
        </div>
      </div>
    );
  };

  const missingDocLabels = dossier.missingDocLabels ?? [];
  const missingAcceptance = missingDocLabels.includes('Thiếu nghiệm thu');
  const missingContract =
    missingDocLabels.includes('Thiếu hợp đồng') || missingDocLabels.includes('Thiếu HĐ giao khoán');

  const supportingSheet = (pane: Exclude<RightPane, 'DNTT'>) => {
    if (pane === 'CONTRACT' && draftingContract) return contractDraftSheet();
    if (pane === 'ADDENDUM' && draftingAddendum) return addendumDraftSheet();
    const meta = slotMeta[pane];
    return (
      <div className="flex flex-col min-h-0 h-full">
        <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-slate-900">{meta.title}</p>
          {((pane === 'ACCEPTANCE' && missingAcceptance) || (pane === 'CONTRACT' && missingContract)) && (
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-rose-600 text-2xl font-black leading-none text-white">
              !
            </span>
          )}
          {(pane === 'CONTRACT' || pane === 'ADDENDUM') && po && (
            <button
              type="button"
              onClick={() => {
                if (pane === 'CONTRACT') setDraftingContract(true);
                else startAddendumDraft();
              }}
              className="min-h-[36px] px-3 rounded-lg bg-slate-900 text-white text-sm font-bold cursor-pointer"
            >
              {pane === 'ADDENDUM'
                ? 'Soạn thảo phụ lục'
                : po.partnerType === 'LABOR'
                ? 'Soạn thảo HĐ giao khoán'
                : 'Soạn thảo hợp đồng'}
            </button>
          )}
        </div>
        {pane === 'CONTRACT' && po?.partnerType === 'LABOR' && (
          <p className="px-3 py-2 text-sm font-semibold text-amber-950 bg-amber-50 border-b border-amber-200">
            PO tổ thợ: Purchasing bắt buộc lập Hợp đồng giao khoán trọn gói vì thợ không tự làm được.
          </p>
        )}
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
          {pane === 'ADDENDUM' && (po?.inlineAddendums ?? []).filter((item) => item.status !== 'CANCELLED').length > 0 && (
            <ul className="space-y-1">
              {(po?.inlineAddendums ?? [])
                .filter((item) => item.status !== 'CANCELLED')
                .map((item) => (
                  <li key={item.id} className="text-sm font-semibold text-slate-800">
                    {item.contractAddendumNumber || item.addendumPoNumber} · {item.workScope} · {formatVND(item.totalAmount)}
                  </li>
                ))}
            </ul>
          )}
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
  const leftBody =
    leftSheet === 'ADDENDUM' ? (
      <div className="flex flex-col min-h-0 h-full">
        {poSheetTabs}
        <div className="flex-1 min-h-0">{supportingSheet('ADDENDUM')}</div>
      </div>
    ) : (
      poSheet
    );
  const phoneBody =
    phonePane === 'PO' ? leftBody : phonePane === 'DNTT' ? dnttSheet : supportingSheet(phonePane);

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
  for (const label of missingDocLabels) {
    alertBits.push({ text: label, tone: 'rose' });
  }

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
      <div className="relative rounded-xl border border-slate-200 bg-white px-3 py-2 space-y-1.5 shrink-0">
        {missingDocLabels.length > 0 && (
          <span
            data-testid="missing-docs-bang"
            title={missingDocLabels.join(' · ')}
            className="absolute top-2 right-2 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-rose-600 text-3xl font-black leading-none text-white shadow-md"
          >
            !
          </span>
        )}
        <div className={`flex flex-wrap items-start justify-between gap-2 ${missingDocLabels.length > 0 ? 'pr-14' : ''}`}>
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-slate-950 break-words">{dossier.vendorName}</h3>
            <p className="text-sm font-semibold text-slate-800">Các thông tin về PO, Tình trạng hồ sơ, tình trạng thanh toán</p>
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
            className={`relative min-h-[40px] px-3 rounded-lg text-sm font-bold cursor-pointer ${
              phonePane === id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-800'
            }`}
          >
            {label}
            {((id === 'ACCEPTANCE' && missingAcceptance) || (id === 'CONTRACT' && missingContract)) && (
              <span className="absolute -top-1 -right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-xs font-black text-white">
                !
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="hidden md:grid md:grid-cols-2 gap-2 items-stretch flex-1 min-h-[62vh]">
        <div className="rounded-xl border border-slate-200 bg-white min-w-0 min-h-0 overflow-hidden">{leftBody}</div>
        <div className="rounded-xl border border-slate-200 bg-white min-w-0 min-h-0 overflow-hidden flex flex-col">
          <div className="flex flex-wrap gap-1.5 p-2 border-b border-slate-200 shrink-0">
            {paneButtons.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRightPane(id)}
                className={`relative min-h-[36px] px-2.5 rounded-lg text-sm font-bold cursor-pointer ${
                  rightPane === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800'
                }`}
              >
                {label}
                {((id === 'ACCEPTANCE' && missingAcceptance) || (id === 'CONTRACT' && missingContract)) && (
                  <span className="absolute -top-1 -right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-xs font-black text-white">
                    !
                  </span>
                )}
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
