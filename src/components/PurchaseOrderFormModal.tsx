import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileCheck2,
  FileText,
  History,
  Loader2,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DirectoryPartner,
  FieldPoProposal,
  PoPartnerType,
  PoPaymentInstallment,
  PoWarrantyMode,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import {
  buildWorkScopeSummaryFromLaborItems,
  calculateLaborNetToGross,
  computePoFinancials,
  DEFAULT_CCCD_ISSUE_PLACE,
  formatPoDisplayNumber,
  getContractTemplateLabel,
  getPartnerTypeLabel,
  LaborWorkItemInput,
  laborUnitPriceFromNet,
  needsFormalContract,
  suggestAcceptanceCriteria,
  syncLaborUnitPriceAndNet,
  suggestContractNumber,
  suggestPartnerCode,
  resolvePoBankCode,
  suggestInstallmentBankCode,
  suggestPoBankCode,
  suggestPoNumber,
  UpsertPurchaseOrderPayload,
  validateLaborPoFields,
} from '../utils/purchaseOrders';
import { canMarkPoInstallmentPaid } from '../utils/permissions';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import {
  computeAdvanceReconciliation,
  getDisbursedOpenAdvancesForProject,
  isPurchaseOrderPaidFromSiteAdvance,
  syncConstructionAdvancesToSiteAdvances,
} from '../utils/siteSupervisorWorkflow';
import {
  buildInstallmentsFromContractor,
  computeContractorPriceDelta,
  formatContractorPaymentRequirement,
} from '../utils/subcontractors';
import {
  buildProjectDraftKey,
  clearProjectFormDraft,
  readProjectFormDraft,
  writeProjectFormDraft,
} from '../utils/formDraftStorage';
import {
  isFieldValid,
  resolveFieldIndicatorMode,
} from '../utils/poFieldValidation';
import {
  getMissingInfoLabel,
  getPoMissingFields,
  getPoSupplementNote,
  getPoSupplementRequestedBy,
  isPoNeedsSupplement,
  MissingInfoFieldKey,
} from '../utils/poProposalWorkflow';
import { AccountantPaymentConfirmModal } from './AccountantPaymentConfirmModal';
import { PaidRedStamp } from './PaidRedStamp';
import { CurrencyInput } from './CurrencyInput';
import { PartnerAutocompleteInput } from './PartnerAutocompleteInput';
import { extractCccdFromImages } from '../services/cccdOcrService';
import { extractQuotationFromFile } from '../services/quotationOcrService';
import { normalizeCccdDateToVN } from '../utils/cccdOcr';
import { parsePaymentInstallmentsFromText } from '../utils/quotationOcr';
import { buildLivePurchaseOrderFromPayload } from '../utils/unifiedPoWorkspace';

export interface PurchaseOrderFormHandle {
  saveDraft: () => Promise<PurchaseOrder | null>;
  validateAndSave: () => Promise<PurchaseOrder | null>;
  getLivePo: () => PurchaseOrder;
}

interface PurchaseOrderFormModalProps {
  project: Project;
  currentUser: UserAccount;
  partnerDirectory?: DirectoryPartner[];
  editingPo?: PurchaseOrder | null;
  prefillContractor?: ProjectContractor | null;
  prefillFieldProposal?: FieldPoProposal | null;
  restrictedPartnerTypes?: PoPartnerType[];
  onClose: () => void;
  onSave: (
    payload: UpsertPurchaseOrderPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; purchaseOrder?: PurchaseOrder }>
    | { ok: boolean; error?: string; purchaseOrder?: PurchaseOrder };
  onCompletePo?: (
    poId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onMarkInstallmentPaid?: (
    poId: string,
    installmentId: string,
    paidDate: string,
    voucherNumber?: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onOpenPrintPreview?: (po: PurchaseOrder) => void;
  onOpenLinkedContract?: (po: PurchaseOrder) => void;
  onOpenPaymentRequest?: (po: PurchaseOrder, installmentId: string) => void;
  /** Nhúng trực tiếp vào UnifiedPoWorkspaceModal (ẩn backdrop, header & footer riêng) */
  embedded?: boolean;
  /** Callback cập nhật bản nháp PO theo thời gian thực sang tab Hợp đồng & ĐNTT */
  onLiveDraftChange?: (po: PurchaseOrder) => void;
  /** Ref điều khiển lưu/validate từ thanh footer của UnifiedPoWorkspaceModal */
  formActionRef?: React.MutableRefObject<PurchaseOrderFormHandle | null>;
  /** Purchasing / Kế toán kiêm nhiệm bấm nút BỔ SUNG cạnh từng trường dữ liệu -> gửi yêu cầu cho PM/Giám sát */
  onRequestMissingInfo?: (
    poId: string,
    fields: MissingInfoFieldKey[],
    note: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  /** Mở quyền bấm nút BỔ SUNG cho Kế toán khi được ủy quyền / Auto-Fallback lập PO */
  allowRequestMissingInfo?: boolean;
}

export const PurchaseOrderFormModal: React.FC<PurchaseOrderFormModalProps> = ({
  project,
  currentUser,
  partnerDirectory = [],
  editingPo,
  prefillContractor,
  prefillFieldProposal,
  restrictedPartnerTypes,
  onClose,
  onSave,
  onCompletePo,
  onMarkInstallmentPaid,
  onOpenPrintPreview,
  onOpenLinkedContract,
  onOpenPaymentRequest,
  embedded = false,
  onLiveDraftChange,
  formActionRef,
  onRequestMissingInfo,
  allowRequestMissingInfo = false,
}) => {
  const existingPos = project.purchaseOrders ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);
  const canFlagMissingInfo = Boolean(
    onRequestMissingInfo &&
      (allowRequestMissingInfo ||
        ['SUPER_ADMIN', 'PROJECT_DIRECTOR', 'PURCHASING'].includes(currentUser.role))
  );
  const [flaggedMissingFields, setFlaggedMissingFields] = useState<MissingInfoFieldKey[]>([]);
  const [missingNoteInput, setMissingNoteInput] = useState('');
  const [sendingMissingReq, setSendingMissingReq] = useState(false);
  const [missingReqBanner, setMissingReqBanner] = useState<string | null>(null);
  const [confirmingInstId, setConfirmingInstId] = useState<string | null>(null);
  const [confirmingInstBusy, setConfirmingInstBusy] = useState(false);
  const [confirmingInstError, setConfirmingInstError] = useState<string | null>(null);

  const serverMissingSet = useMemo(() => {
    if (!isPoNeedsSupplement(editingPo)) return new Set<MissingInfoFieldKey>();
    return new Set<MissingInfoFieldKey>(getPoMissingFields(editingPo));
  }, [editingPo?.proposalStatus, editingPo?.missingFields, editingPo?.missingInfoRequest?.fields]);

  const toggleFlagMissingField = (key: MissingInfoFieldKey) => {
    setMissingReqBanner(null);
    setFlaggedMissingFields((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const isFieldFlagged = (key?: MissingInfoFieldKey) =>
    Boolean(key && (flaggedMissingFields.includes(key) || serverMissingSet.has(key)));

  const flaggedInputCls = (key?: MissingInfoFieldKey, base = 'border-slate-300') =>
    isFieldFlagged(key)
      ? 'border-rose-500 bg-rose-50/70 ring-1 ring-rose-300'
      : base;

  const isPoPaidLocked = Boolean(
    editingPo &&
      (editingPo.installments.some((i) => i.isPaid) ||
        (project.paymentRequests ?? []).some(
          (r) => r.poId === editingPo.id && r.status === 'PAID'
        ))
  );

  const renderFormatHint = (hint: string | null) =>
    hint ? (
      <p className="mt-1 text-[10px] font-semibold text-rose-600 leading-tight">
        {hint}
      </p>
    ) : null;

  const renderFieldLabelRow = (
    labelText: React.ReactNode,
    isValid: boolean,
    missingKey?: MissingInfoFieldKey,
    testIdSuffix?: string,
    opts?: { isOptional?: boolean }
  ) => {
    const staged = Boolean(missingKey && flaggedMissingFields.includes(missingKey));
    const alreadyRequested = Boolean(missingKey && serverMissingSet.has(missingKey));
    const indicatorMode = resolveFieldIndicatorMode({
      isValid,
      isOptional: opts?.isOptional,
      canRequestMissing: Boolean(canFlagMissingInfo && missingKey),
      isPaidLocked: isPoPaidLocked,
    });
    return (
      <div className="mb-1 flex items-center justify-between gap-1.5">
        <label className="font-semibold text-slate-700 leading-snug min-w-0">
          {labelText}
        </label>
        <div className="inline-flex items-center gap-1 shrink-0">
          {indicatorMode === 'check' && (
            <span
              data-testid={testIdSuffix ? `field-check-${testIdSuffix}` : undefined}
              title="Thông tin hợp lệ"
              className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"
            >
              <Check className="h-3 w-3 stroke-[3]" />
            </span>
          )}
          {indicatorMode === 'bosung' && alreadyRequested && !staged && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase text-rose-700">
              Cần bổ sung
            </span>
          )}
          {indicatorMode === 'bosung' && missingKey && (
            <button
              type="button"
              data-testid={testIdSuffix ? `field-bosung-${testIdSuffix}` : undefined}
              onClick={() => toggleFlagMissingField(missingKey)}
              className={`rounded border px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide transition-colors cursor-pointer ${
                staged
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-amber-300 bg-amber-50 text-amber-900 hover:border-rose-400 hover:bg-rose-50 hover:text-rose-700'
              }`}
              title={
                staged
                  ? 'Bỏ chọn yêu cầu bổ sung trường này'
                  : 'Đánh dấu yêu cầu PM / Giám sát bổ sung trường này'
              }
            >
              {staged ? '✓ BỔ SUNG' : 'BỔ SUNG'}
            </button>
          )}
        </div>
      </div>
    );
  };

  const handleSendInlineMissingRequest = async () => {
    if (!onRequestMissingInfo || flaggedMissingFields.length === 0) return;
    setSendingMissingReq(true);
    setErrorMsg(null);
    let targetPoId = editingPo?.id ?? null;
    if (!targetPoId) {
      // Nếu Purchasing mở trực tiếp nhà thầu chưa lưu PO (VD: Thiên An) và bấm BỔ SUNG -> tự động lưu nháp lên Supabase trước
      const savedRes = await onSave(buildPayload());
      if (!savedRes.ok || !savedRes.purchaseOrder) {
        setSendingMissingReq(false);
        setErrorMsg(
          savedRes.error ||
            'Cần nhập ít nhất tên đối tác để lưu nháp PO trước khi gửi yêu cầu bổ sung.'
        );
        return;
      }
      targetPoId = savedRes.purchaseOrder.id;
    }
    const res = await onRequestMissingInfo(
      targetPoId,
      flaggedMissingFields,
      missingNoteInput.trim()
    );
    setSendingMissingReq(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể gửi yêu cầu bổ sung thông tin.');
      return;
    }
    const audienceLabel =
      partnerType === 'SUBCONTRACTOR' ? 'PM phụ trách dự án' : 'PM / Giám sát';
    setMissingReqBanner(
      `Đã lưu Supabase & gửi yêu cầu bổ sung (${flaggedMissingFields
        .map((k) => getMissingInfoLabel(k))
        .join(', ')}) tới ${audienceLabel}!`
    );
    setFlaggedMissingFields([]);
    setMissingNoteInput('');
  };
  const allSyncedAdvances = useMemo(
    () => syncConstructionAdvancesToSiteAdvances(project),
    [project]
  );
  const openAdvances = useMemo(
    () => getDisbursedOpenAdvancesForProject(project, currentUser.id),
    [project, currentUser.id]
  );

  interface DraftLaborRow extends LaborWorkItemInput {
    id: string;
    criteriaTouched?: boolean;
  }

  const isNewBlankPo = !editingPo && !prefillContractor && !prefillFieldProposal;
  const draftKey = buildProjectDraftKey('po_form', project.id);
  const savedDraft = useMemo(
    () =>
      isNewBlankPo
        ? readProjectFormDraft<{
            partnerType?: PoPartnerType;
            partnerCode?: string;
            partnerName?: string;
            partnerDob?: string;
            partnerAttention?: string;
            partnerAddress?: string;
            partnerEmail?: string;
            partnerMobile?: string;
            partnerTaxCode?: string;
            partnerRepName?: string;
            partnerRepTitle?: string;
            partnerIdCard?: string;
            partnerIdCardDate?: string;
            partnerIdCardPlace?: string;
            refText?: string;
            workScope?: string;
            laborRows?: DraftLaborRow[];
            preTaxAmount?: number;
            vatPercent?: number;
            clientQuotedAmount?: number;
            bankAccountNumber?: string;
            bankName?: string;
            bankAccountHolder?: string;
            termsNote?: string;
          }>(draftKey)
        : null,
    [isNewBlankPo, draftKey]
  );

  const [draftRestored, setDraftRestored] = useState<boolean>(() =>
    Boolean(
      savedDraft &&
        (savedDraft.partnerName ||
          savedDraft.workScope ||
          savedDraft.preTaxAmount ||
          (savedDraft.laborRows && savedDraft.laborRows.some((r) => r.name || r.netAmount > 0)))
    )
  );
  const canEditClientQuote =
    currentUser.role !== 'SITE_SUPERVISOR' &&
    !(currentUser.role === 'PURCHASING' && project.createdById !== currentUser.id);

  const allowedTypes: PoPartnerType[] =
    restrictedPartnerTypes && restrictedPartnerTypes.length > 0
      ? restrictedPartnerTypes
      : ['SUBCONTRACTOR', 'SUPPLIER', 'LABOR'];

  const rawInitialPartnerType: PoPartnerType =
    editingPo?.partnerType ??
    prefillFieldProposal?.targetType ??
    savedDraft?.partnerType ??
    allowedTypes[0];
  const initialPartnerType: PoPartnerType = allowedTypes.includes(rawInitialPartnerType)
    ? rawInitialPartnerType
    : allowedTypes[0];
  const initialPartnerName =
    editingPo?.partnerName ??
    prefillFieldProposal?.partnerName ??
    prefillContractor?.name ??
    savedDraft?.partnerName ??
    '';
  const initialPartnerCode =
    editingPo?.partnerCode ??
    savedDraft?.partnerCode ??
    (initialPartnerName
      ? suggestPartnerCode(initialPartnerName, initialPartnerType)
      : initialPartnerType === 'LABOR'
      ? 'NC'
      : 'NCC');

  const createEmptyLaborRow = (idx = 1): DraftLaborRow => ({
    id: `labor-row-${Date.now()}-${idx}`,
    name: '',
    quantity: 1,
    unit: 'm2',
    acceptanceCriteria: '',
    unitPriceNet: 0,
    netAmount: 0,
    criteriaTouched: false,
  });

  const buildInitialLaborRows = (): DraftLaborRow[] => {
    if (editingPo?.laborWorkItems && editingPo.laborWorkItems.length > 0) {
      return editingPo.laborWorkItems.map((it, idx) => ({
        id: it.id || `labor-row-${idx + 1}`,
        name: it.name,
        quantity: it.quantity,
        unit: it.unit,
        acceptanceCriteria: it.acceptanceCriteria || suggestAcceptanceCriteria(it.name),
        unitPriceNet: it.unitPriceNet || laborUnitPriceFromNet(it.netAmount, it.quantity),
        netAmount: it.netAmount,
        criteriaTouched: true,
      }));
    }
    if (prefillFieldProposal?.laborWorkItems && prefillFieldProposal.laborWorkItems.length > 0) {
      return prefillFieldProposal.laborWorkItems.map((it, idx) => ({
        id: it.id || `labor-row-${idx + 1}`,
        name: it.name,
        quantity: it.quantity,
        unit: it.unit,
        acceptanceCriteria: it.acceptanceCriteria || suggestAcceptanceCriteria(it.name),
        unitPriceNet: it.unitPriceNet || laborUnitPriceFromNet(it.netAmount, it.quantity),
        netAmount: it.netAmount,
        criteriaTouched: true,
      }));
    }
    if (savedDraft?.laborRows && savedDraft.laborRows.length > 0) {
      return savedDraft.laborRows.map((row) => ({
        ...row,
        unitPriceNet:
          row.unitPriceNet || laborUnitPriceFromNet(row.netAmount, row.quantity),
      }));
    }
    if (editingPo?.partnerType === 'LABOR') {
      if (editingPo.hdgktgData?.boqItems && editingPo.hdgktgData.boqItems.length > 0) {
        return editingPo.hdgktgData.boqItems.map((b, idx) => {
          const netAmount = Math.round((b.amount || 0) * 0.9);
          const quantity = b.quantity || 1;
          return {
            id: b.id || `labor-row-${idx + 1}`,
            name: b.name || editingPo.workScope || '',
            quantity,
            unit: b.unit || 'Gói',
            acceptanceCriteria: b.acceptanceCriteria || suggestAcceptanceCriteria(b.name || ''),
            unitPriceNet: laborUnitPriceFromNet(netAmount, quantity),
            netAmount,
            criteriaTouched: true,
          };
        });
      }
      const fallbackNet =
        typeof editingPo.laborTotalNet === 'number' && editingPo.laborTotalNet > 0
          ? editingPo.laborTotalNet
          : Math.round((editingPo.preTaxAmount || 0) * 0.9);
      return [
        {
          id: 'labor-row-1',
          name: editingPo.workScope || '',
          quantity: 1,
          unit: 'Gói',
          acceptanceCriteria: suggestAcceptanceCriteria(editingPo.workScope || ''),
          unitPriceNet: laborUnitPriceFromNet(fallbackNet, 1),
          netAmount: fallbackNet,
          criteriaTouched: false,
        },
      ];
    }
    if (prefillFieldProposal?.targetType === 'LABOR') {
      const fallbackNet =
        typeof prefillFieldProposal.laborTotalNet === 'number' &&
        prefillFieldProposal.laborTotalNet > 0
          ? prefillFieldProposal.laborTotalNet
          : Math.round((prefillFieldProposal.amount || 0) * 0.9);
      return [
        {
          id: 'labor-row-1',
          name: prefillFieldProposal.workScope || '',
          quantity: 1,
          unit: 'Gói',
          acceptanceCriteria: suggestAcceptanceCriteria(prefillFieldProposal.workScope || ''),
          unitPriceNet: laborUnitPriceFromNet(fallbackNet, 1),
          netAmount: fallbackNet,
          criteriaTouched: false,
        },
      ];
    }
    return [createEmptyLaborRow(1)];
  };

  const [partnerType, setPartnerType] = useState<PoPartnerType>(initialPartnerType);
  const [partnerCode, setPartnerCode] = useState<string>(initialPartnerCode);
  const [partnerCodeTouched, setPartnerCodeTouched] = useState<boolean>(
    Boolean(editingPo || savedDraft?.partnerCode)
  );
  const [partnerName, setPartnerName] = useState<string>(initialPartnerName);
  const [partnerDob, setPartnerDob] = useState<string>(
    editingPo?.partnerDob ??
      editingPo?.hdgktgData?.partyBDob ??
      prefillFieldProposal?.partnerDob ??
      savedDraft?.partnerDob ??
      ''
  );
  const [partnerAttention, setPartnerAttention] = useState<string>(
    editingPo?.partnerAttention ??
      prefillContractor?.contactPerson ??
      savedDraft?.partnerAttention ??
      ''
  );
  const [partnerAddress, setPartnerAddress] = useState<string>(
    editingPo?.partnerAddress ??
      prefillFieldProposal?.partnerAddress ??
      savedDraft?.partnerAddress ??
      ''
  );
  const [partnerEmail, setPartnerEmail] = useState<string>(
    editingPo?.partnerEmail ?? savedDraft?.partnerEmail ?? ''
  );
  const [partnerMobile, setPartnerMobile] = useState<string>(
    editingPo?.partnerMobile ??
      prefillFieldProposal?.phone ??
      prefillContractor?.contactPhone ??
      savedDraft?.partnerMobile ??
      ''
  );
  const [partnerIdCard, setPartnerIdCard] = useState<string>(
    editingPo?.partnerIdCard ??
      prefillFieldProposal?.idCardNumber ??
      savedDraft?.partnerIdCard ??
      ''
  );
  const [partnerTaxCode, setPartnerTaxCode] = useState<string>(
    editingPo?.partnerTaxCode ||
      (initialPartnerType === 'LABOR' ? prefillFieldProposal?.idCardNumber || '' : '') ||
      savedDraft?.partnerTaxCode ||
      ''
  );
  const [taxCodeTouched, setTaxCodeTouched] = useState<boolean>(
    Boolean(editingPo?.partnerTaxCode && editingPo.partnerTaxCode !== editingPo.partnerIdCard)
  );
  const [partnerRepName, setPartnerRepName] = useState<string>(
    editingPo?.partnerRepName ?? savedDraft?.partnerRepName ?? ''
  );
  const [partnerRepTitle, setPartnerRepTitle] = useState<string>(
    editingPo?.partnerRepTitle ?? savedDraft?.partnerRepTitle ?? 'Giám đốc'
  );
  const [partnerIdCardDate, setPartnerIdCardDate] = useState<string>(
    editingPo?.partnerIdCardDate ??
      prefillFieldProposal?.idCardDate ??
      savedDraft?.partnerIdCardDate ??
      ''
  );
  const [partnerIdCardPlace, setPartnerIdCardPlace] = useState<string>(
    editingPo?.partnerIdCardPlace ??
      prefillFieldProposal?.idCardPlace ??
      savedDraft?.partnerIdCardPlace ??
      (initialPartnerType === 'LABOR' ? DEFAULT_CCCD_ISSUE_PLACE : '')
  );
  const [partnerIdCardFrontUrl, setPartnerIdCardFrontUrl] = useState<string | undefined>(
    editingPo?.partnerIdCardFrontUrl ?? prefillFieldProposal?.idCardFrontUrl
  );
  const [partnerIdCardBackUrl, setPartnerIdCardBackUrl] = useState<string | undefined>(
    editingPo?.partnerIdCardBackUrl ?? prefillFieldProposal?.idCardBackUrl
  );
  const cccdFrontFileRef = useRef<File | null>(null);
  const cccdBackFileRef = useRef<File | null>(null);
  const [isScanningCccd, setIsScanningCccd] = useState(false);
  const [cccdOcrNotice, setCccdOcrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [poDate, setPoDate] = useState<string>(editingPo?.poDate ?? todayIso);
  const [poSeqOverride, setPoSeqOverride] = useState<string>(
    String(existingPos.length).padStart(2, '0')
  );
  const [refText, setRefText] = useState<string>(
    editingPo?.refText ?? savedDraft?.refText ?? ''
  );
  const [refAttachmentUrl, setRefAttachmentUrl] = useState<string | undefined>(
    editingPo?.refAttachmentUrl ?? editingPo?.quotationFileUrl
  );
  const [refAttachmentName, setRefAttachmentName] = useState<string | undefined>(
    editingPo?.refAttachmentName ?? editingPo?.quotationFileName
  );
  const refAttachmentFileRef = useRef<File | null>(null);
  const [isScanningQuotation, setIsScanningQuotation] = useState(false);
  const [quotationOcrProgressText, setQuotationOcrProgressText] = useState('');
  const [quotationOcrNotice, setQuotationOcrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [laborRows, setLaborRows] = useState<DraftLaborRow[]>(buildInitialLaborRows);
  const [workScope, setWorkScope] = useState<string>(
    editingPo?.workScope ??
      prefillFieldProposal?.workScope ??
      prefillContractor?.trade ??
      savedDraft?.workScope ??
      ''
  );
  const [workScopeTouched, setWorkScopeTouched] = useState<boolean>(
    Boolean(editingPo?.workScope && !editingPo.laborWorkItems?.length)
  );
  const [preTaxAmount, setPreTaxAmount] = useState<number>(
    editingPo?.preTaxAmount ??
      prefillFieldProposal?.laborTotalGross ??
      prefillFieldProposal?.amount ??
      prefillContractor?.quotedAmount ??
      savedDraft?.preTaxAmount ??
      0
  );
  const [vatPercent, setVatPercent] = useState<number>(
    editingPo?.vatPercent ??
      (initialPartnerType === 'LABOR'
        ? 0
        : prefillFieldProposal
        ? prefillFieldProposal.hasInvoice
          ? 8
          : 0
        : savedDraft?.vatPercent ?? 8)
  );
  const [clientQuotedAmount, setClientQuotedAmount] = useState<number>(
    editingPo?.clientQuotedAmount ??
      prefillContractor?.initialQuotedAmount ??
      savedDraft?.clientQuotedAmount ??
      0
  );
  const [isPaidFromAdvance, setIsPaidFromAdvance] = useState<boolean>(() =>
    editingPo
      ? isPurchaseOrderPaidFromSiteAdvance(editingPo)
      : Boolean(prefillFieldProposal?.isPaidFromAdvance)
  );
  const [linkedAdvanceId, setLinkedAdvanceId] = useState<string>(() => {
    const explicit =
      editingPo?.linkedAdvanceId ?? prefillFieldProposal?.linkedAdvanceId ?? '';
    if (explicit) return explicit;
    const initPaidFromAdvance = editingPo
      ? isPurchaseOrderPaidFromSiteAdvance(editingPo)
      : Boolean(prefillFieldProposal?.isPaidFromAdvance);
    if (initPaidFromAdvance && openAdvances.length > 0) {
      return openAdvances[0].id;
    }
    return '';
  });
  const linkedFieldProposalId =
    editingPo?.linkedFieldProposalId ?? prefillFieldProposal?.id;
  const [contractNumber, setContractNumber] = useState<string>(
    editingPo?.contractNumber ?? ''
  );
  const [contractNumberTouched, setContractNumberTouched] = useState<boolean>(
    Boolean(editingPo?.contractNumber)
  );

  const initialVatPercent =
    editingPo?.vatPercent ??
    (prefillFieldProposal ? (prefillFieldProposal.hasInvoice ? 8 : 0) : 8);
  const initialPreTaxAmount =
    editingPo?.preTaxAmount ??
    prefillFieldProposal?.amount ??
    prefillContractor?.quotedAmount ??
    0;

  const [installments, setInstallments] = useState<PoPaymentInstallment[]>(() => {
    if (editingPo?.installments && editingPo.installments.length > 0) {
      return editingPo.installments;
    }
    if (prefillContractor) {
      const initialTotalWithVat = Math.round(
        initialPreTaxAmount * (1 + initialVatPercent / 100)
      );
      return buildInstallmentsFromContractor(prefillContractor, initialTotalWithVat);
    }
    if (initialPartnerType === 'LABOR') {
      const laborInitTotal =
        prefillFieldProposal?.laborTotalGross ?? prefillFieldProposal?.amount ?? 0;
      return [
        {
          id: `po-inst-${Date.now()}-1`,
          label: 'Đợt 1 - Thanh toán sau nghiệm thu',
          percent: 100,
          amount: laborInitTotal,
          dueCondition: 'Sau khi nghiệm thu hoàn thành và ký Biên bản thanh lý',
          paymentDays: 7,
          isPaid: false,
        },
      ];
    }
    return [
      {
        id: `po-inst-${Date.now()}-1`,
        label: 'Đợt 1 - Tạm ứng',
        percent: 30,
        amount: 0,
        dueCondition: 'Ngay sau khi ký PO/Hợp đồng và nhận hồ sơ đề nghị tạm ứng',
        paymentDays: 7,
        isPaid: false,
      },
      {
        id: `po-inst-${Date.now()}-2`,
        label: 'Đợt 2 - Quyết toán',
        percent: 70,
        amount: 0,
        dueCondition: 'Sau khi nghiệm thu hoàn thành và đầy đủ hồ sơ quyết toán',
        paymentDays: 15,
        isPaid: false,
      },
    ];
  });

  const [hasFinalSettlement, setHasFinalSettlement] = useState<boolean>(
    typeof editingPo?.finalSettlementAmount === 'number'
  );
  const [finalSettlementAmount, setFinalSettlementAmount] = useState<number>(
    editingPo?.finalSettlementAmount ?? 0
  );

  const [bankAccountNumber, setBankAccountNumber] = useState<string>(
    editingPo?.bankAccountNumber ??
      prefillFieldProposal?.bankAccountNumber ??
      savedDraft?.bankAccountNumber ??
      ''
  );
  const [bankName, setBankName] = useState<string>(
    editingPo?.bankName ??
      prefillFieldProposal?.bankName ??
      savedDraft?.bankName ??
      ''
  );
  const [bankAccountHolder, setBankAccountHolder] = useState<string>(
    editingPo?.bankAccountHolder ??
      prefillFieldProposal?.bankAccountHolder ??
      (initialPartnerType === 'LABOR' && initialPartnerName
        ? initialPartnerName.toUpperCase()
        : '') ??
      savedDraft?.bankAccountHolder ??
      ''
  );
  const [bankHolderTouched, setBankHolderTouched] = useState<boolean>(
    Boolean(
      editingPo?.bankAccountHolder &&
        editingPo.bankAccountHolder.toUpperCase() !== editingPo.partnerName.toUpperCase()
    )
  );
  const [startDate, setStartDate] = useState<string>(
    editingPo?.startDate ?? project.startDate ?? todayIso
  );
  const [endDate, setEndDate] = useState<string>(
    editingPo?.endDate ?? project.endDate ?? todayIso
  );
  const [warrantyMode, setWarrantyMode] = useState<PoWarrantyMode>(
    editingPo?.warrantyMode ?? (initialPartnerType === 'LABOR' ? 'NONE' : 'RETENTION')
  );
  const [warrantyRetentionPercent, setWarrantyRetentionPercent] = useState<number>(
    editingPo?.warrantyRetentionPercent ?? (initialPartnerType === 'LABOR' ? 0 : 5)
  );
  const [warrantyMonths, setWarrantyMonths] = useState<number>(
    editingPo?.warrantyMonths ?? (initialPartnerType === 'LABOR' ? 0 : 12)
  );
  const [termsNote, setTermsNote] = useState<string>(
    editingPo?.termsNote ?? savedDraft?.termsNote ?? ''
  );

  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAuditHistory, setShowAuditHistory] = useState(false);

  // Inline payment confirmation state for an unpaid installment
  const [payingInstId, setPayingInstId] = useState<string | null>(null);
  const [payDateInput, setPayDateInput] = useState<string>(todayIso);
  const [payVoucherInput, setPayVoucherInput] = useState<string>('');

  useEffect(() => {
    if (!isNewBlankPo) return;
    if (
      !partnerName &&
      !workScope &&
      !preTaxAmount &&
      !partnerMobile &&
      !bankAccountNumber &&
      !laborRows.some((r) => r.name || r.netAmount > 0)
    ) {
      return;
    }
    writeProjectFormDraft(draftKey, {
      partnerType,
      partnerCode,
      partnerName,
      partnerDob,
      partnerAttention,
      partnerAddress,
      partnerEmail,
      partnerMobile,
      partnerTaxCode,
      partnerRepName,
      partnerRepTitle,
      partnerIdCard,
      partnerIdCardDate,
      partnerIdCardPlace,
      refText,
      workScope,
      laborRows,
      preTaxAmount,
      vatPercent,
      clientQuotedAmount,
      bankAccountNumber,
      bankName,
      bankAccountHolder,
      termsNote,
    });
  }, [
    isNewBlankPo,
    draftKey,
    partnerType,
    partnerCode,
    partnerName,
    partnerDob,
    partnerAttention,
    partnerAddress,
    partnerEmail,
    partnerMobile,
    partnerTaxCode,
    partnerRepName,
    partnerRepTitle,
    partnerIdCard,
    partnerIdCardDate,
    partnerIdCardPlace,
    refText,
    workScope,
    laborRows,
    preTaxAmount,
    vatPercent,
    clientQuotedAmount,
    bankAccountNumber,
    bankName,
    bankAccountHolder,
    termsNote,
  ]);

  const handleClearPoDraft = () => {
    clearProjectFormDraft(draftKey);
    const defaultType = allowedTypes[0];
    setPartnerType(defaultType);
    setPartnerCode(defaultType === 'LABOR' ? 'NC' : 'NCC');
    setPartnerCodeTouched(false);
    setPartnerName('');
    setPartnerDob('');
    setPartnerAttention('');
    setPartnerAddress('');
    setPartnerEmail('');
    setPartnerMobile('');
    setPartnerTaxCode('');
    setTaxCodeTouched(false);
    setPartnerRepName('');
    setPartnerRepTitle('Giám đốc');
    setPartnerIdCard('');
    setPartnerIdCardDate('');
    setPartnerIdCardPlace(defaultType === 'LABOR' ? DEFAULT_CCCD_ISSUE_PLACE : '');
    setRefText('');
    setWorkScope('');
    setWorkScopeTouched(false);
    setLaborRows([createEmptyLaborRow(1)]);
    setPreTaxAmount(0);
    setVatPercent(defaultType === 'LABOR' ? 0 : 8);
    setClientQuotedAmount(0);
    setBankAccountNumber('');
    setBankName('');
    setBankAccountHolder('');
    setBankHolderTouched(false);
    setTermsNote('');
    setDraftRestored(false);
  };

  const computedPoNumber = useMemo(() => {
    if (editingPo) return editingPo.poNumber;
    return suggestPoNumber(
      poDate,
      project.code,
      partnerCode,
      existingPos,
      poSeqOverride
    );
  }, [editingPo, poDate, project.code, partnerCode, existingPos, poSeqOverride]);

  const computedBankPaymentCode = useMemo(() => {
    if (editingPo) return resolvePoBankCode(editingPo, project.code);
    return suggestPoBankCode(project.code, partnerCode, computedPoNumber);
  }, [editingPo, project.code, partnerCode, computedPoNumber]);

  const laborSummary = useMemo(() => {
    if (partnerType !== 'LABOR') return null;
    return calculateLaborNetToGross(laborRows);
  }, [partnerType, laborRows]);

  const syncInstallmentsForTotal = (
    prev: PoPaymentInstallment[],
    nextTotal: number
  ): PoPaymentInstallment[] => {
    const unpaid = prev.filter((i) => !i.isPaid);
    if (unpaid.length === 0) return prev;
    return prev.map((inst) => {
      if (inst.isPaid) return inst;
      const pct = Math.max(0, Math.min(100, Number(inst.percent) || 0));
      const nextAmt =
        unpaid.length === 1 && pct === 100
          ? nextTotal
          : Math.round((nextTotal * pct) / 100);
      return { ...inst, amount: nextAmt };
    });
  };

  const applyLaborRowsUpdate = (nextRows: DraftLaborRow[]) => {
    setLaborRows(nextRows);
    const summary = calculateLaborNetToGross(nextRows);
    setVatPercent(0);
    setPreTaxAmount(summary.totalGross);
    if (!workScopeTouched) {
      setWorkScope(buildWorkScopeSummaryFromLaborItems(summary.items));
    }
    setInstallments((prev) => syncInstallmentsForTotal(prev, summary.totalGross));
  };

  const handleLaborRowChange = (id: string, patch: Partial<DraftLaborRow>) => {
    const nextRows = laborRows.map((row) => {
      if (row.id !== id) return row;
      const merged: DraftLaborRow = syncLaborUnitPriceAndNet(row, patch);
      if (patch.acceptanceCriteria !== undefined) {
        merged.criteriaTouched = true;
      } else if (patch.name !== undefined && !merged.criteriaTouched) {
        merged.acceptanceCriteria = patch.name.trim()
          ? suggestAcceptanceCriteria(patch.name)
          : '';
      }
      return merged;
    });
    applyLaborRowsUpdate(nextRows);
  };

  const handleAddLaborRow = () => {
    applyLaborRowsUpdate([...laborRows, createEmptyLaborRow(laborRows.length + 1)]);
  };

  const handleRemoveLaborRow = (id: string) => {
    if (laborRows.length <= 1) return;
    applyLaborRowsUpdate(laborRows.filter((row) => row.id !== id));
  };

  const laborValidationStatus = useMemo(() => {
    if (partnerType !== 'LABOR') return { ok: true, missingFields: [] as string[] };
    return validateLaborPoFields(
      {
        partnerName,
        partnerDob,
        partnerAddress,
        partnerMobile,
        partnerIdCard,
        partnerIdCardDate,
        partnerIdCardPlace,
        partnerIdCardFrontUrl,
        partnerIdCardBackUrl,
        bankAccountNumber,
        bankAccountHolder,
        bankName,
        laborWorkItems: laborRows,
        preTaxAmount,
      },
      { requireWorkItems: true }
    );
  }, [
    partnerType,
    partnerName,
    partnerDob,
    partnerAddress,
    partnerMobile,
    partnerIdCard,
    partnerIdCardDate,
    partnerIdCardPlace,
    partnerIdCardFrontUrl,
    partnerIdCardBackUrl,
    bankAccountNumber,
    bankAccountHolder,
    bankName,
    laborRows,
    preTaxAmount,
  ]);

  const effectivePreTax =
    partnerType === 'LABOR' && laborSummary
      ? laborSummary.totalGross
      : preTaxAmount;
  const effectiveVatPercent = partnerType === 'LABOR' ? 0 : vatPercent;

  const financialPreview = useMemo(
    () =>
      computePoFinancials({
        preTaxAmount: effectivePreTax,
        vatPercent: effectiveVatPercent,
        partnerType,
        installments,
        finalSettlementAmount: hasFinalSettlement ? finalSettlementAmount : undefined,
        warrantyMode,
        warrantyRetentionPercent,
      }),
    [
      effectivePreTax,
      effectiveVatPercent,
      partnerType,
      installments,
      hasFinalSettlement,
      finalSettlementAmount,
      warrantyMode,
      warrantyRetentionPercent,
    ]
  );

  const effectiveSuggestedContractNo = useMemo(() => {
    if (!needsFormalContract(financialPreview.totalAmount, partnerType)) return '';
    return suggestContractNumber(
      poDate,
      partnerType,
      partnerCode,
      existingPos.length + 1
    );
  }, [financialPreview.totalAmount, poDate, partnerType, partnerCode, existingPos.length]);

  const displayContractNumber = contractNumberTouched
    ? contractNumber
    : effectiveSuggestedContractNo;

  const handlePartnerNameChange = (val: string) => {
    setPartnerName(val);
    if (!partnerCodeTouched && !editingPo) {
      setPartnerCode(suggestPartnerCode(val, partnerType));
    }
    if (!bankHolderTouched) {
      setBankAccountHolder(val.trim().toUpperCase());
    }
  };

  const handlePartnerIdCardChange = (val: string) => {
    setPartnerIdCard(val);
    if (partnerType === 'LABOR' && !taxCodeTouched) {
      setPartnerTaxCode(val.replace(/\s+/g, ''));
    }
  };

  const handlePartnerTypeChange = (nextType: PoPartnerType) => {
    setPartnerType(nextType);
    if (!partnerCodeTouched && !editingPo) {
      setPartnerCode(
        partnerName.trim()
          ? suggestPartnerCode(partnerName, nextType)
          : nextType === 'LABOR'
          ? 'NC'
          : 'NCC'
      );
    }
    if (nextType === 'LABOR') {
      setVatPercent(0);
      if (!partnerIdCardPlace.trim()) {
        setPartnerIdCardPlace(DEFAULT_CCCD_ISSUE_PLACE);
      }
      if (!taxCodeTouched && partnerIdCard.trim()) {
        setPartnerTaxCode(partnerIdCard.replace(/\s+/g, ''));
      }
      if (!bankHolderTouched && partnerName.trim()) {
        setBankAccountHolder(partnerName.trim().toUpperCase());
      }
      if (isNewBlankPo) {
        setWarrantyMode('NONE');
        setWarrantyRetentionPercent(0);
        setWarrantyMonths(0);
      }
      const nextSummary = calculateLaborNetToGross(laborRows);
      setPreTaxAmount(nextSummary.totalGross);
      if (
        isNewBlankPo &&
        installments.every((i) => !i.isPaid && i.amount === 0)
      ) {
        setInstallments([
          {
            id: `po-inst-${Date.now()}-1`,
            label: 'Đợt 1 - Thanh toán sau nghiệm thu',
            percent: 100,
            amount: nextSummary.totalGross,
            dueCondition: 'Sau khi nghiệm thu hoàn thành và ký Biên bản thanh lý',
            paymentDays: 7,
            isPaid: false,
          },
        ]);
      } else {
        setInstallments((prev) => syncInstallmentsForTotal(prev, nextSummary.totalGross));
      }
    }
  };

  const handleFileUpload = async (
    file: File,
    field: 'REF' | 'CCCD_FRONT' | 'CCCD_BACK'
  ) => {
    if (field === 'REF') {
      refAttachmentFileRef.current = file;
      setRefAttachmentName(file.name);
      setQuotationOcrNotice(null);
    } else if (field === 'CCCD_FRONT') {
      cccdFrontFileRef.current = file;
      setCccdOcrNotice(null);
    } else if (field === 'CCCD_BACK') {
      cccdBackFileRef.current = file;
      setCccdOcrNotice(null);
    }
    setUploadingField(field);
    setErrorMsg(null);
    const res = await uploadFileToNikkohStorage(file, 'purchase-orders', project.id);
    setUploadingField(null);
    if (!res.ok || !res.publicUrl) {
      setErrorMsg(res.error || 'Không thể tải tệp lên Supabase Storage.');
      if (field === 'REF') {
        void handleScanQuotationWithGemini(file);
      }
      return;
    }
    if (field === 'REF') {
      setRefAttachmentUrl(res.publicUrl);
      setRefAttachmentName(res.fileName || file.name);
      void handleScanQuotationWithGemini(file);
    } else if (field === 'CCCD_FRONT') {
      setPartnerIdCardFrontUrl(res.publicUrl);
    } else {
      setPartnerIdCardBackUrl(res.publicUrl);
    }
  };

  const handleSelectDirectoryPartner = (partner: DirectoryPartner) => {
    handlePartnerNameChange(partner.name);
    if (partner.code) setPartnerCode(partner.code);
    if (partner.contactName) setPartnerAttention(partner.contactName);
    if (partner.address) setPartnerAddress(partner.address);
    if (partner.email) setPartnerEmail(partner.email);
    if (partner.phone) setPartnerMobile(partner.phone);
    if (partner.taxCode) {
      setPartnerTaxCode(partner.taxCode);
      setTaxCodeTouched(true);
    }
    if (partner.repName) setPartnerRepName(partner.repName);
    if (partner.repTitle) setPartnerRepTitle(partner.repTitle);
    if (partner.dateOfBirth) {
      setPartnerDob(normalizeCccdDateToVN(partner.dateOfBirth) || partner.dateOfBirth);
    }
    if (partner.idCardNumber) {
      setPartnerIdCard(partner.idCardNumber);
      if (partnerType === 'LABOR') {
        setPartnerTaxCode(partner.idCardNumber);
      }
    }
    if (partner.idCardDate) {
      setPartnerIdCardDate(normalizeCccdDateToVN(partner.idCardDate) || partner.idCardDate);
    }
    if (partner.idCardPlace) setPartnerIdCardPlace(partner.idCardPlace);
    if (partner.idCardFrontUrl) setPartnerIdCardFrontUrl(partner.idCardFrontUrl);
    if (partner.idCardBackUrl) setPartnerIdCardBackUrl(partner.idCardBackUrl);
    if (partner.bankAccountNumber) setBankAccountNumber(partner.bankAccountNumber);
    if (partner.bankName) setBankName(partner.bankName);
    if (partner.bankAccountHolder) {
      setBankAccountHolder(partner.bankAccountHolder);
      setBankHolderTouched(true);
    }
  };

  const handleScanCccdWithGemini = async () => {
    const hasImg = Boolean(
      cccdFrontFileRef.current ||
        cccdBackFileRef.current ||
        partnerIdCardFrontUrl ||
        partnerIdCardBackUrl
    );
    if (!hasImg) return;
    setIsScanningCccd(true);
    setCccdOcrNotice(null);
    try {
      const res = await extractCccdFromImages({
        frontFile: cccdFrontFileRef.current,
        backFile: cccdBackFileRef.current,
        frontUrl: partnerIdCardFrontUrl,
        backUrl: partnerIdCardBackUrl,
      });
      if (!res.ok || !res.data) {
        setCccdOcrNotice({
          type: 'error',
          text:
            res.error ||
            'Không đọc được thông tin từ ảnh CCCD. Vui lòng thử ảnh rõ nét hơn hoặc nhập thủ công.',
        });
        return;
      }
      const d = res.data;
      if (d.fullName) {
        handlePartnerNameChange(d.fullName);
        if (!bankAccountHolder.trim()) {
          setBankAccountHolder(d.fullName.toUpperCase());
        }
      }
      if (d.idNumber) {
        setPartnerIdCard(d.idNumber);
        if (!taxCodeTouched || partnerType === 'LABOR') {
          setPartnerTaxCode(d.idNumber);
        }
      }
      if (d.dateOfBirth) setPartnerDob(d.dateOfBirth);
      if (d.permanentAddress) setPartnerAddress(d.permanentAddress);
      if (d.issueDate) setPartnerIdCardDate(d.issueDate);
      if (d.issuePlace) setPartnerIdCardPlace(d.issuePlace);
      setCccdOcrNotice({
        type: 'success',
        text: `Đã tự động điền thông tin từ ảnh CCCD (${res.extractedCount ?? 0}/6 trường) — Vui lòng kiểm tra lại`,
      });
    } finally {
      setIsScanningCccd(false);
    }
  };

  const handleScanQuotationWithGemini = async (overrideFile?: File) => {
    const source: File | string | undefined =
      overrideFile ?? refAttachmentFileRef.current ?? refAttachmentUrl;
    if (!source) return;
    const displayName =
      overrideFile?.name || refAttachmentFileRef.current?.name || refAttachmentName;
    setIsScanningQuotation(true);
    setQuotationOcrProgressText('Đang chuẩn bị phân tích báo giá...');
    setQuotationOcrNotice(null);
    try {
      const res = await extractQuotationFromFile(source, displayName, (p) =>
        setQuotationOcrProgressText(p.message)
      );
      if (!res.ok || !res.data) {
        setQuotationOcrNotice({
          type: 'error',
          text:
            res.error ||
            'AI chưa đọc được dữ liệu từ file báo giá. Vui lòng kiểm tra file rõ nét hơn hoặc nhập thủ công.',
        });
        return;
      }
      const d = res.data;
      if (d.partnerName) {
        handlePartnerNameChange(d.partnerName);
      }
      if (d.contactName) {
        setPartnerAttention(d.contactName);
        if (!partnerRepName.trim()) {
          setPartnerRepName(d.contactName);
        }
      }
      if (d.address) setPartnerAddress(d.address);
      if (d.phone) setPartnerMobile(d.phone);
      if (d.email) setPartnerEmail(d.email);
      if (d.taxCodeOrId) {
        if (partnerType === 'LABOR') {
          setPartnerIdCard(d.taxCodeOrId.replace(/\D/g, ''));
        }
        setPartnerTaxCode(d.taxCodeOrId);
        setTaxCodeTouched(true);
      }
      if (d.refCode && !refText.trim()) {
        setRefText(d.refCode);
      }
      if (d.bankAccountNumber) setBankAccountNumber(d.bankAccountNumber);
      if (d.bankName) setBankName(d.bankName);
      if (d.bankAccountHolder || d.partnerName) {
        setBankAccountHolder(d.bankAccountHolder || d.partnerName);
        setBankHolderTouched(true);
      }

      if (d.items.length > 0) {
        const formattedScope = d.items
          .map((it, idx) => {
            const qtyUnit = `${it.quantity} ${it.unit || 'gói'}`;
            const pricePart =
              it.unitPrice > 0
                ? ` × ${formatVND(it.unitPrice)} = ${formatVND(it.totalAmount)}`
                : it.totalAmount > 0
                ? ` = ${formatVND(it.totalAmount)}`
                : '';
            return `${idx + 1}. ${it.name} (${qtyUnit}${pricePart})`;
          })
          .join('\n');
        setWorkScope(formattedScope);
        setWorkScopeTouched(true);

        if (partnerType === 'LABOR') {
          const nextRows: DraftLaborRow[] = d.items.map((it, idx) => ({
            id: `po-labor-ocr-${Date.now()}-${idx + 1}`,
            name: it.name,
            quantity: it.quantity || 1,
            unit: it.unit || 'gói',
            acceptanceCriteria: suggestAcceptanceCriteria(it.name),
            unitPriceNet:
              it.unitPrice || laborUnitPriceFromNet(it.totalAmount, it.quantity || 1),
            netAmount: it.totalAmount,
            criteriaTouched: false,
          }));
          setLaborRows(nextRows);
          const nextSummary = calculateLaborNetToGross(nextRows);
          setPreTaxAmount(nextSummary.totalGross);
          setInstallments((prev) =>
            syncInstallmentsForTotal(prev, nextSummary.totalGross)
          );
        }
      }

      if (partnerType !== 'LABOR') {
        const nextVat = d.vatPercent >= 0 ? d.vatPercent : vatPercent;
        if (d.vatPercent >= 0) setVatPercent(nextVat);
        const nextPreTax =
          d.preTaxAmount > 0
            ? d.preTaxAmount
            : d.totalAmount > 0
            ? Math.round(d.totalAmount / (1 + nextVat / 100))
            : 0;
        if (nextPreTax > 0) {
          setPreTaxAmount(nextPreTax);
          const nextTotal =
            d.totalAmount > 0
              ? d.totalAmount
              : Math.round(nextPreTax * (1 + nextVat / 100));
          const parsedSchedule = parsePaymentInstallmentsFromText(
            d.paymentTerms,
            nextTotal
          );
          setInstallments((prev) => {
            const hasPaid = prev.some((i) => i.isPaid);
            if (!hasPaid && parsedSchedule && parsedSchedule.length > 0) {
              return parsedSchedule.map((item, idx) => ({
                id: `po-inst-ocr-${Date.now()}-${idx + 1}`,
                label: item.label,
                percent: item.percent,
                amount: item.amount,
                dueCondition: item.dueCondition,
                paymentDays: idx === 0 ? 7 : 15,
                isPaid: false,
              }));
            }
            return syncInstallmentsForTotal(prev, nextTotal);
          });
        }
      }

      const extraNoteParts = [
        d.paymentTerms ? `Thanh toán (theo báo giá): ${d.paymentTerms}` : '',
        d.notes ? d.notes : '',
      ].filter(Boolean);
      if (extraNoteParts.length > 0) {
        setTermsNote((prev) => {
          const base = prev.trim();
          const addition = extraNoteParts.join('\n');
          if (!base) return addition;
          if (base.includes(addition)) return base;
          return `${base}\n${addition}`;
        });
      }

      setQuotationOcrNotice({
        type: 'success',
        text: `✨ AI đã tự động trích xuất ${res.extractedCount ?? 0} nhóm thông tin từ "${
          displayName || 'file báo giá'
        }" (gồm ${d.items.length} hạng mục) — Vui lòng kiểm tra lại trước khi lưu.`,
      });
    } finally {
      setIsScanningQuotation(false);
      setQuotationOcrProgressText('');
    }
  };

  const handleInstallmentChange = (
    id: string,
    patch: Partial<PoPaymentInstallment>
  ) => {
    setInstallments((prev) =>
      prev.map((inst) => {
        if (inst.id !== id || inst.isPaid) return inst;
        const next = { ...inst, ...patch };
        const total = financialPreview.totalAmount;
        if (patch.percent !== undefined && total > 0) {
          next.amount = Math.round((total * Math.max(0, Math.min(100, patch.percent))) / 100);
        } else if (patch.amount !== undefined && total > 0) {
          next.percent = Math.round((Math.max(0, patch.amount) / total) * 1000) / 10;
        }
        return next;
      })
    );
  };

  const handleAddInstallment = () => {
    setInstallments((prev) => [
      ...prev,
      {
        id: `po-inst-${Date.now()}-${prev.length + 1}`,
        label: `Đợt ${prev.length + 1}`,
        percent: 0,
        amount: 0,
        dueCondition: '',
        paymentDays: 7,
        isPaid: false,
      },
    ]);
  };

  const handleRemoveInstallment = (id: string) => {
    setInstallments((prev) => prev.filter((i) => i.id !== id || i.isPaid));
  };

  const buildPayload = (): UpsertPurchaseOrderPayload => ({
    id: editingPo?.id,
    poNumber: computedPoNumber,
    projectCode: project.code,
    bankPaymentCode: computedBankPaymentCode,
    poDate,
    partnerType,
    partnerCode: partnerCode.trim().toUpperCase(),
    partnerName,
    partnerDob: partnerType === 'LABOR' ? partnerDob.trim() : undefined,
    partnerAttention,
    partnerAddress,
    partnerEmail,
    partnerMobile,
    partnerTaxCode,
    partnerRepName,
    partnerRepTitle,
    partnerIdCard,
    partnerIdCardDate,
    partnerIdCardPlace,
    partnerIdCardFrontUrl,
    partnerIdCardBackUrl,
    refText,
    refAttachmentUrl,
    refAttachmentName,
    workScope:
      workScope.trim() ||
      (partnerType === 'LABOR' && laborSummary
        ? buildWorkScopeSummaryFromLaborItems(laborSummary.items)
        : ''),
    laborWorkItems: partnerType === 'LABOR' ? laborRows : undefined,
    laborTotalNet: partnerType === 'LABOR' ? laborSummary?.totalNet : undefined,
    laborTncnTax: partnerType === 'LABOR' ? laborSummary?.tncnTax : undefined,
    laborTotalGross: partnerType === 'LABOR' ? laborSummary?.totalGross : undefined,
    preTaxAmount: effectivePreTax,
    vatPercent: effectiveVatPercent,
    clientQuotedAmount: clientQuotedAmount > 0 ? clientQuotedAmount : undefined,
    contractNumber: displayContractNumber,
    installments,
    finalSettlementAmount: hasFinalSettlement ? finalSettlementAmount : undefined,
    bankAccountNumber,
    bankName,
    bankAccountHolder,
    startDate,
    endDate,
    warrantyMode,
    warrantyRetentionPercent: warrantyMode === 'RETENTION' ? warrantyRetentionPercent : 0,
    warrantyMonths,
    termsNote,
    linkedContractorId: editingPo?.linkedContractorId ?? prefillContractor?.id,
    paymentSource: isPaidFromAdvance ? 'SITE_ADVANCE' : 'DIRECT_DNTT',
    isPaidFromAdvance,
    linkedAdvanceId: isPaidFromAdvance
      ? linkedAdvanceId || openAdvances[0]?.id || undefined
      : undefined,
    linkedFieldProposalId,
  });

  const scrollErrorIntoView = () => {
    modalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (
    action: 'SAVE' | 'COMPLETE' | 'PRINT' | 'CONTRACT'
  ) => {
    setErrorMsg(null);
    if (partnerType === 'LABOR' && action !== 'SAVE' && !laborValidationStatus.ok) {
      setErrorMsg(
        laborValidationStatus.error ||
          'Vui lòng nhập đầy đủ thông tin cá nhân, CCCD 2 mặt, ngân hàng và hạng mục công việc.'
      );
      scrollErrorIntoView();
      return;
    }

    setSaving(true);
    const res = await onSave(buildPayload());
    if (!res.ok || !res.purchaseOrder) {
      setSaving(false);
      setErrorMsg(res.error || 'Không thể lưu Đơn đặt hàng (PO).');
      scrollErrorIntoView();
      return;
    }

    if (isNewBlankPo) {
      clearProjectFormDraft(draftKey);
    }

    let savedPo = res.purchaseOrder;
    if (action === 'COMPLETE' && onCompletePo) {
      const doneRes = await onCompletePo(savedPo.id);
      if (doneRes && doneRes.ok === false) {
        setSaving(false);
        setErrorMsg(doneRes.error || 'Không thể hoàn thành PO.');
        scrollErrorIntoView();
        return;
      }
      savedPo = {
        ...savedPo,
        status: 'COMPLETED',
        postCompletionEditedFields: [],
      };
    }

    setSaving(false);
    if (action === 'PRINT' && onOpenPrintPreview) {
      onClose();
      onOpenPrintPreview(savedPo);
      return;
    }
    if (action === 'CONTRACT' && onOpenLinkedContract) {
      onClose();
      onOpenLinkedContract(savedPo);
      return;
    }
    onClose();
  };

  const handleConfirmInstallmentPaid = async (
    instId: string,
    override?: { paidDate: string; voucherNumber: string }
  ) => {
    if (!editingPo || !onMarkInstallmentPaid) return;
    const finalDate = override?.paidDate || payDateInput || todayIso;
    const finalVoucher =
      override?.voucherNumber !== undefined ? override.voucherNumber : payVoucherInput;
    setConfirmingInstBusy(true);
    setConfirmingInstError(null);
    setErrorMsg(null);
    const res = await onMarkInstallmentPaid(
      editingPo.id,
      instId,
      finalDate,
      finalVoucher
    );
    setConfirmingInstBusy(false);
    if (res && res.ok === false) {
      const msg = res.error || 'Không thể xác nhận thanh toán đợt chi.';
      setConfirmingInstError(msg);
      setErrorMsg(msg);
      return;
    }
    setInstallments((prev) =>
      prev.map((i) =>
        i.id === instId
          ? {
              ...i,
              isPaid: true,
              paidDate: finalDate,
              voucherNumber: finalVoucher.trim(),
              paidByName: currentUser.name,
            }
          : i
      )
    );
    setPayingInstId(null);
    setConfirmingInstId(null);
    setPayVoucherInput('');
  };

  const isEditedAfterCompletion =
    Boolean(editingPo) &&
    editingPo!.status === 'COMPLETED' &&
    editingPo!.postCompletionEditedFields.length > 0;

  const handleSaveAndOpenDntt = async (installmentId: string) => {
    if (!onOpenPaymentRequest) return;
    setErrorMsg(null);
    if (partnerType === 'LABOR' && !laborValidationStatus.ok) {
      setErrorMsg(
        laborValidationStatus.error ||
          'Vui lòng nhập đầy đủ thông tin cá nhân, CCCD 2 mặt, ngân hàng và hạng mục công việc trước khi lập ĐNTT.'
      );
      scrollErrorIntoView();
      return;
    }
    setSaving(true);
    const res = await onSave(buildPayload());
    setSaving(false);
    if (!res.ok || !res.purchaseOrder) {
      setErrorMsg(res.error || 'Không thể lưu PO trước khi mở ĐNTT.');
      scrollErrorIntoView();
      return;
    }
    onOpenPaymentRequest(res.purchaseOrder, installmentId);
  };

  // Live-sync draft PO snapshot to UnifiedPoWorkspaceModal (for Tab ② Contract & Tab ③ ĐNTT)
  const buildLivePoSnapshot = (): PurchaseOrder =>
    buildLivePurchaseOrderFromPayload(
      buildPayload(),
      editingPo,
      project,
      currentUser
    );

  const lastLiveSignatureRef = React.useRef<string>('');
  useEffect(() => {
    if (!onLiveDraftChange) return;
    const payload = buildPayload();
    const sig = JSON.stringify([
      payload,
      editingPo?.id,
      editingPo?.status,
      editingPo?.revision,
      editingPo?.proposalStatus,
      editingPo?.missingFields,
      editingPo?.supplementNote,
      editingPo?.missingInfoRequest,
      editingPo?.contractStatus,
      editingPo?.contractReviewStatus,
      editingPo?.contractApprovedForPrint,
      editingPo?.hdtcData,
      editingPo?.hdgktgData,
    ]);
    if (sig === lastLiveSignatureRef.current) return;
    lastLiveSignatureRef.current = sig;
    onLiveDraftChange(
      buildLivePurchaseOrderFromPayload(payload, editingPo, project, currentUser)
    );
  });

  // Expose imperative save/validate actions for UnifiedPoWorkspaceModal footer
  useEffect(() => {
    if (!formActionRef) return;
    formActionRef.current = {
      getLivePo: () => buildLivePoSnapshot(),
      saveDraft: async () => {
        setErrorMsg(null);
        setSaving(true);
        const res = await onSave(buildPayload());
        setSaving(false);
        if (!res.ok || !res.purchaseOrder) {
          setErrorMsg(res.error || 'Không thể lưu Đơn đặt hàng (PO).');
          scrollErrorIntoView();
          return null;
        }
        if (isNewBlankPo) {
          clearProjectFormDraft(draftKey);
        }
        return res.purchaseOrder;
      },
      validateAndSave: async () => {
        setErrorMsg(null);
        if (partnerType === 'LABOR' && !laborValidationStatus.ok) {
          setErrorMsg(
            laborValidationStatus.error ||
              'Vui lòng nhập đầy đủ thông tin cá nhân, CCCD 2 mặt, ngân hàng và hạng mục công việc.'
          );
          scrollErrorIntoView();
          return null;
        }
        setSaving(true);
        const res = await onSave(buildPayload());
        setSaving(false);
        if (!res.ok || !res.purchaseOrder) {
          setErrorMsg(res.error || 'Không thể lưu Đơn đặt hàng (PO).');
          scrollErrorIntoView();
          return null;
        }
        if (isNewBlankPo) {
          clearProjectFormDraft(draftKey);
        }
        return res.purchaseOrder;
      },
    };
    return () => {
      if (formActionRef) formActionRef.current = null;
    };
  });

  const embeddedBody = (
    <div
      ref={modalBodyRef}
      className={
        embedded
          ? 'p-4 sm:p-5 space-y-5 text-xs bg-white'
          : 'p-5 overflow-y-auto space-y-5 text-xs'
      }
    >
          {draftRestored && isNewBlankPo && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-sky-900 flex items-center justify-between gap-2">
              <span className="font-medium">
                Đã tự động khôi phục bản nháp Đơn đặt hàng (PO) chưa lưu của dự án này.
              </span>
              <button
                type="button"
                onClick={handleClearPoDraft}
                className="inline-flex items-center gap-1 font-semibold text-sky-800 hover:underline whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Xóa nháp</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              data-testid="po-form-error-banner"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-800 font-semibold flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {partnerType === 'LABOR' && !laborValidationStatus.ok && (
            <div
              data-testid="po-labor-validation-reminder"
              className="rounded-lg border border-amber-300 bg-amber-50/80 px-3.5 py-2 text-amber-950 text-[11px]"
            >
              <span className="font-bold">Hồ sơ Nhân công bắt buộc trước khi Hoàn thành PO / Tạo HĐGKTG:</span>{' '}
              Còn thiếu <span className="font-semibold">{laborValidationStatus.missingFields.join(', ')}</span>.
            </div>
          )}

          {!editingPo && prefillContractor && (
            <div
              data-testid="po-prefill-contractor-banner"
              className="rounded-lg border border-amber-300 bg-amber-50/70 px-3.5 py-2.5 text-amber-950 space-y-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-xs">
                  Chỉ định nhà thầu từ Dự án: {prefillContractor.name}
                </span>
                <span className="px-2 py-0.5 rounded border border-amber-300 bg-white text-[11px] font-bold text-amber-900">
                  {formatContractorPaymentRequirement(prefillContractor)}
                </span>
              </div>
              <p className="text-[11px] text-amber-900">
                Người liên hệ:{' '}
                <strong>{prefillContractor.contactPerson || 'Chưa có'}</strong> · SĐT:{' '}
                <strong className="font-mono-tabular">
                  {prefillContractor.contactPhone || 'Chưa có'}
                </strong>{' '}
                · Giá chốt giao thầu:{' '}
                <strong className="font-mono-tabular">
                  {formatVND(prefillContractor.quotedAmount)}
                </strong>
                {(() => {
                  const delta = computeContractorPriceDelta(prefillContractor);
                  if (delta.kind === 'SAVED') {
                    return ` (Tiết kiệm ${formatVND(delta.absDiffAmount)} / -${delta.diffPercent}% so với chào ban đầu)`;
                  }
                  return '';
                })()}
              </p>
            </div>
          )}

          {isPaidFromAdvance && (
            <div
              data-testid="po-modal-advance-lock-banner"
              className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-blue-950 font-semibold flex items-start gap-2"
            >
              <Lock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  Đã thanh toán bằng nguồn Tạm ứng — KHÔNG lập ĐNTT
                </p>
                <p className="text-[11px] font-normal text-blue-900 mt-0.5">
                  PO này đã chi trực tiếp từ khoản tạm ứng công trường nên hệ thống khóa lập Đề nghị thanh toán (ĐNTT) và không tính trùng vào công nợ KT-02; giá trị PO sẽ tự động đối trừ vào bảng Hoàn ứng.
                </p>
              </div>
            </div>
          )}


          {showAuditHistory && editingPo && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <p className="font-bold text-slate-800">Nhật ký chỉnh sửa &amp; Rev PO</p>
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {editingPo.editHistory.map((log) => (
                  <div
                    key={log.id}
                    className="rounded border border-slate-200 bg-white px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">
                        [{log.target}] {log.fieldLabel}:
                      </span>{' '}
                      <span className="line-through text-rose-600">{log.oldValue}</span>{' '}
                      → <span className="font-bold text-emerald-700">{log.newValue}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 font-mono-tabular">
                      {log.editedBy} · {new Date(log.editedAt).toLocaleString('vi-VN')}
                      {log.revisionNo > 0 ? ` · Rev.${String(log.revisionNo).padStart(2, '0')}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Inline Purchasing "BỔ SUNG" Request Bar (sticky when >= 1 field flagged) */}
          {missingReqBanner && (
            <div
              data-testid="inline-missing-req-success"
              className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                {missingReqBanner}
              </span>
              <button
                type="button"
                onClick={() => setMissingReqBanner(null)}
                className="p-0.5 text-emerald-700 hover:bg-emerald-100 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isPoNeedsSupplement(editingPo) &&
            flaggedMissingFields.length === 0 && (
              <div
                data-testid="po-form-needs-info-banner"
                className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 text-xs text-rose-900 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold">
                    Đang chờ {partnerType === 'SUBCONTRACTOR' ? 'PM phụ trách dự án' : 'PM / Giám sát'} bổ sung ({getPoSupplementRequestedBy(editingPo)}):
                  </p>
                  <p className="mt-0.5">
                    {getPoMissingFields(editingPo)
                      .map((k) => getMissingInfoLabel(k))
                      .join(' · ')}
                  </p>
                  {getPoSupplementNote(editingPo) && (
                    <p className="mt-0.5 italic text-rose-700">
                      “{getPoSupplementNote(editingPo)}”
                    </p>
                  )}
                </div>
              </div>
            )}

          {canFlagMissingInfo && flaggedMissingFields.length > 0 && (
            <div
              data-testid="inline-bosung-bar"
              className="sticky top-0 z-20 rounded-xl border-2 border-rose-400 bg-rose-50 p-3 shadow-md space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-rose-900 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  Đã chọn {flaggedMissingFields.length} mục cần{' '}
                  {partnerType === 'SUBCONTRACTOR' ? 'PM phụ trách dự án' : 'PM / Giám sát'} bổ sung:
                </span>
                <button
                  type="button"
                  onClick={() => setFlaggedMissingFields([])}
                  className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                >
                  Bỏ chọn tất cả
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {flaggedMissingFields.map((key) => (
                  <span
                    key={key}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-800"
                  >
                    {getMissingInfoLabel(key)}
                    <button
                      type="button"
                      onClick={() => toggleFlagMissingField(key)}
                      className="text-rose-500 hover:text-rose-800 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  data-testid="inline-bosung-note-input"
                  value={missingNoteInput}
                  onChange={(e) => setMissingNoteInput(e.target.value)}
                  placeholder={`Ghi chú thêm cho ${
                    partnerType === 'SUBCONTRACTOR' ? 'PM phụ trách dự án' : 'PM / Giám sát'
                  } (tùy chọn)...`}
                  className="flex-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="button"
                  data-testid="inline-bosung-send-btn"
                  disabled={sendingMissingReq}
                  onClick={() => void handleSendInlineMissingRequest()}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-extrabold text-white shadow-xs hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                >
                  {sendingMissingReq ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  Gửi yêu cầu bổ sung
                </button>
              </div>
            </div>
          )}

          {/* 1. Partner Type & Smart PO Number */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold uppercase tracking-wider text-slate-700">
                1. Phân loại Đối tác &amp; Đánh số Chứng từ PO
              </span>
              {editingPo ? (
                <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 font-medium">
                  Số PO gốc giữ nguyên · Sửa thông tin Đối tác mới tăng Rev
                </span>
              ) : null}
            </div>

            {/* Partner Type Radio Pills */}
            <div
              className={`grid grid-cols-1 ${
                allowedTypes.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
              } gap-2.5`}
            >
              {allowedTypes.map((type) => {
                const active = partnerType === type;
                return (
                  <label
                    key={type}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="partnerType"
                      value={type}
                      checked={active}
                      onChange={() => handlePartnerTypeChange(type)}
                      className="sr-only"
                    />
                    <span className="font-semibold">{getPartnerTypeLabel(type)}</span>
                    <span
                      className={`ml-auto text-[10px] px-1.5 py-0.5 rounded font-mono-tabular ${
                        active ? 'bg-slate-700 text-amber-300' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {type === 'LABOR' ? 'HĐGKTG' : 'HĐTC'}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ngày lập PO (DATE) *
                </label>
                <input
                  type="date"
                  value={poDate}
                  onChange={(e) => setPoDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mã NCC / Nhân công *
                </label>
                <input
                  type="text"
                  value={partnerCode}
                  onChange={(e) => {
                    setPartnerCodeTouched(true);
                    setPartnerCode(e.target.value.toUpperCase());
                  }}
                  placeholder="VD: TAV, ANCUONG..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold uppercase"
                />
              </div>
              {!editingPo ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số thứ tự PO
                  </label>
                  <input
                    type="text"
                    value={poSeqOverride}
                    onChange={(e) => setPoSeqOverride(e.target.value)}
                    placeholder="00, 01, 02..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>
              ) : (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phiên bản (Rev)
                  </label>
                  <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 font-mono-tabular font-bold text-slate-800">
                    {editingPo.revision > 0
                      ? `Rev.${String(editingPo.revision).padStart(2, '0')}`
                      : 'Bản gốc (00)'}
                  </div>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số PO chính thức
                </label>
                <div
                  data-testid="po-number-preview"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900 truncate"
                  title={formatPoDisplayNumber(
                    computedPoNumber,
                    editingPo?.revision ?? 0
                  )}
                >
                  {formatPoDisplayNumber(computedPoNumber, editingPo?.revision ?? 0)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mã chuyển khoản
                </label>
                <div
                  data-testid="po-bank-payment-code"
                  className="px-3 py-2 rounded-lg border border-sky-300 bg-sky-50 font-mono-tabular font-bold text-sky-950"
                >
                  {computedBankPaymentCode}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nội dung CK đợt 1
                </label>
                <div
                  data-testid="po-bank-transfer-memo"
                  className="px-3 py-2 rounded-lg border border-sky-300 bg-sky-50 font-mono-tabular font-semibold text-sky-950 truncate"
                  title={`${suggestInstallmentBankCode(computedBankPaymentCode, 1)} TT`}
                >
                  {suggestInstallmentBankCode(computedBankPaymentCode, 1)} TT
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tham chiếu Báo giá (Ref)
                </label>
                <input
                  type="text"
                  value={refText}
                  onChange={(e) => setRefText(e.target.value)}
                  placeholder="VD: Báo giá số BG-05/2026 ngày 10/06/2026"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
              <div>
                {renderFieldLabelRow(
                  'Đính kèm Báo giá có xác nhận (PDF / Ảnh / Excel)',
                  isFieldValid('attachment', refAttachmentUrl).isValid,
                  'QUOTATION_FILE',
                  'quotation'
                )}
                <div className={`flex flex-wrap items-center gap-2 rounded-lg ${isFieldFlagged('QUOTATION_FILE') ? 'border border-rose-500 bg-rose-50/70 p-1.5' : ''}`}>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingField === 'REF' ? 'Đang tải...' : 'Tải file báo giá'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.xls,.xlsx,.csv,.docx,.doc,.rtf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileUpload(f, 'REF');
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="po-quotation-ocr-btn"
                    disabled={
                      isScanningQuotation ||
                      uploadingField === 'REF' ||
                      (!refAttachmentFileRef.current && !refAttachmentUrl)
                    }
                    onClick={() => void handleScanQuotationWithGemini()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold shadow-xs transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                    title="Dùng AI Gemini đọc file PDF scan / Ảnh / Excel báo giá và tự động điền toàn bộ form PO"
                  >
                    {isScanningQuotation ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{quotationOcrProgressText || 'AI đang đọc báo giá...'}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>✨ AI Đọc Báo giá (Tự động điền)</span>
                      </>
                    )}
                  </button>
                  {refAttachmentUrl ? (
                    <a
                      href={refAttachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 font-semibold hover:underline truncate max-w-[200px]"
                    >
                      {refAttachmentName || 'Xem báo giá đính kèm'}
                    </a>
                  ) : refAttachmentName ? (
                    <span className="text-slate-700 font-semibold truncate max-w-[200px]">
                      {refAttachmentName}
                    </span>
                  ) : (
                    <span className="text-slate-400">Chưa đính kèm file</span>
                  )}
                </div>
                {quotationOcrNotice && (
                  <div
                    className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium flex items-start gap-2 border ${
                      quotationOcrNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {quotationOcrNotice.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                    )}
                    <span>{quotationOcrNotice.text}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 2. Partner Details */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="font-bold uppercase tracking-wider text-slate-700">
              2. Thông tin Đối tác / {getPartnerTypeLabel(partnerType)}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={partnerType === 'LABOR' ? '' : 'sm:col-span-2'}>
                {renderFieldLabelRow(
                  partnerType === 'LABOR'
                    ? 'Họ và tên người nhận khoán (Bên B) *'
                    : 'Tên Nhà cung cấp / Nhà thầu phụ *',
                  isFieldValid('text', partnerName).isValid,
                  'CONTACT_TAX',
                  'partnerName'
                )}
                <PartnerAutocompleteInput
                  required
                  value={partnerName}
                  partners={partnerDirectory}
                  filterGroup={partnerType}
                  onChange={handlePartnerNameChange}
                  onSelectPartner={handleSelectDirectoryPartner}
                  placeholder={
                    partnerType === 'LABOR'
                      ? 'Gõ tên để chọn từ Danh bạ hoặc nhập mới (VD: Nguyễn Văn A)'
                      : 'Gõ tên để chọn từ Danh bạ hoặc nhập mới...'
                  }
                  className={`w-full px-3 pr-8 py-2 rounded-lg border ${flaggedInputCls('CONTACT_TAX')}`}
                />
                {renderFormatHint(isFieldValid('text', partnerName).errorHint)}
              </div>

              {partnerType === 'LABOR' && (
                <div>
                  {renderFieldLabelRow(
                    'Ngày sinh (theo CCCD) *',
                    isFieldValid('date', partnerDob).isValid,
                    'CCCD_INFO',
                    'partnerDob'
                  )}
                  <input
                    type="text"
                    data-testid="po-labor-dob-input"
                    value={partnerDob}
                    onChange={(e) => setPartnerDob(e.target.value)}
                    placeholder="dd/mm/yyyy (VD: 15/08/1988)"
                    className={`w-full px-3 py-2 rounded-lg border font-mono-tabular ${flaggedInputCls('CCCD_INFO')}`}
                  />
                  {renderFormatHint(isFieldValid('date', partnerDob).errorHint)}
                </div>
              )}

              <div>
                {renderFieldLabelRow(
                  'Người liên hệ (Attention)',
                  isFieldValid('text', partnerAttention).isValid,
                  'CONTACT_TAX',
                  'partnerAttention',
                  { isOptional: partnerType === 'LABOR' }
                )}
                <input
                  type="text"
                  value={partnerAttention}
                  onChange={(e) => setPartnerAttention(e.target.value)}
                  placeholder="VD: Mr Thắng"
                  className={`w-full px-3 py-2 rounded-lg border ${flaggedInputCls('CONTACT_TAX')}`}
                />
              </div>
              <div>
                {renderFieldLabelRow(
                  <>Số điện thoại liên hệ (Mobile) {partnerType === 'LABOR' ? '*' : ''}</>,
                  isFieldValid('mobile', partnerMobile).isValid,
                  'CONTACT_TAX',
                  'partnerMobile'
                )}
                <input
                  type="text"
                  data-testid="po-partner-mobile-input"
                  value={partnerMobile}
                  onChange={(e) => setPartnerMobile(e.target.value)}
                  placeholder="0904..."
                  className={`w-full px-3 py-2 rounded-lg border font-mono-tabular ${flaggedInputCls('CONTACT_TAX')}`}
                />
                {renderFormatHint(isFieldValid('mobile', partnerMobile).errorHint)}
              </div>
              <div>
                {renderFieldLabelRow(
                  'Email',
                  isFieldValid('email', partnerEmail).isValid,
                  undefined,
                  'partnerEmail',
                  { isOptional: true }
                )}
                <input
                  type="email"
                  value={partnerEmail}
                  onChange={(e) => setPartnerEmail(e.target.value)}
                  placeholder="contact@partner.vn"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
                {renderFormatHint(isFieldValid('email', partnerEmail).errorHint)}
              </div>
              <div>
                {renderFieldLabelRow(
                  partnerType === 'LABOR'
                    ? 'Mã số thuế cá nhân (Tự điền theo số CCCD)'
                    : 'Mã số thuế / ĐKDN',
                  isFieldValid(
                    partnerType === 'LABOR' ? 'cccd' : 'taxCode',
                    partnerTaxCode
                  ).isValid,
                  partnerType === 'LABOR' ? 'CCCD_INFO' : 'CONTACT_TAX',
                  'partnerTaxCode'
                )}
                <input
                  type="text"
                  value={partnerTaxCode}
                  onChange={(e) => {
                    setTaxCodeTouched(true);
                    setPartnerTaxCode(e.target.value);
                  }}
                  placeholder={partnerType === 'LABOR' ? 'Tự động theo 12 số CCCD' : '010xxxxxxx'}
                  className={`w-full px-3 py-2 rounded-lg border font-mono-tabular ${flaggedInputCls(partnerType === 'LABOR' ? 'CCCD_INFO' : 'CONTACT_TAX')}`}
                />
                {renderFormatHint(
                  isFieldValid(
                    partnerType === 'LABOR' ? 'cccd' : 'taxCode',
                    partnerTaxCode
                  ).errorHint
                )}
              </div>
              <div className="sm:col-span-2">
                {renderFieldLabelRow(
                  partnerType === 'LABOR'
                    ? 'Địa chỉ thường trú (theo CCCD) *'
                    : 'Địa chỉ doanh nghiệp',
                  isFieldValid('text', partnerAddress).isValid,
                  partnerType === 'LABOR' ? 'CCCD_INFO' : 'CONTACT_TAX',
                  'partnerAddress'
                )}
                <input
                  type="text"
                  data-testid="po-partner-address-input"
                  value={partnerAddress}
                  onChange={(e) => setPartnerAddress(e.target.value)}
                  placeholder={
                    partnerType === 'LABOR'
                      ? 'Số nhà, Thôn/Xóm/Tổ dân phố, Xã/Phường, Tỉnh/Thành phố...'
                      : 'Địa chỉ xuất hóa đơn / cư trú...'
                  }
                  className={`w-full px-3 py-2 rounded-lg border ${flaggedInputCls(partnerType === 'LABOR' ? 'CCCD_INFO' : 'CONTACT_TAX')}`}
                />
                {renderFormatHint(isFieldValid('text', partnerAddress).errorHint)}
              </div>

              {partnerType !== 'LABOR' ? (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Người đại diện ký HĐ (Bên B)
                    </label>
                    <input
                      type="text"
                      value={partnerRepName}
                      onChange={(e) => setPartnerRepName(e.target.value)}
                      placeholder="Họ và tên người đại diện pháp luật"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Chức vụ</label>
                    <input
                      type="text"
                      value={partnerRepTitle}
                      onChange={(e) => setPartnerRepTitle(e.target.value)}
                      placeholder="Giám đốc"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                </>
              ) : (
                <div className={`sm:col-span-2 rounded-lg border p-3.5 space-y-3 ${isFieldFlagged('CCCD_IMAGES') ? 'border-rose-500 bg-rose-50/70' : 'border-amber-200 bg-amber-50/60'}`}>
                  {renderFieldLabelRow(
                    <span className="font-bold text-amber-900">
                      Thông tin Căn cước công dân &amp; Ảnh CCCD 2 mặt (Bắt buộc cho Nhân công để lập HĐGKTG)
                    </span>,
                    isFieldValid('attachment', partnerIdCardFrontUrl).isValid &&
                      isFieldValid('attachment', partnerIdCardBackUrl).isValid,
                    'CCCD_IMAGES',
                    'cccdImages'
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      {renderFieldLabelRow(
                        'Số CCCD (12 chữ số) *',
                        isFieldValid('cccd', partnerIdCard).isValid,
                        'CCCD_INFO',
                        'cccdNumber'
                      )}
                      <input
                        type="text"
                        required
                        data-testid="po-labor-cccd-input"
                        value={partnerIdCard}
                        onChange={(e) => handlePartnerIdCardChange(e.target.value)}
                        placeholder="0010xxxxxxxx (12 số)"
                        className={`w-full px-3 py-2 rounded-lg border bg-white font-mono-tabular font-semibold ${flaggedInputCls('CCCD_INFO')}`}
                      />
                      {renderFormatHint(isFieldValid('cccd', partnerIdCard).errorHint)}
                    </div>
                    <div>
                      {renderFieldLabelRow(
                        'Ngày cấp CCCD *',
                        isFieldValid('date', partnerIdCardDate).isValid,
                        'CCCD_INFO',
                        'cccdDate'
                      )}
                      <input
                        type="text"
                        data-testid="po-labor-cccd-date-input"
                        value={partnerIdCardDate}
                        onChange={(e) => setPartnerIdCardDate(e.target.value)}
                        placeholder="dd/mm/yyyy"
                        className={`w-full px-3 py-2 rounded-lg border bg-white font-mono-tabular ${flaggedInputCls('CCCD_INFO')}`}
                      />
                      {renderFormatHint(isFieldValid('date', partnerIdCardDate).errorHint)}
                    </div>
                    <div>
                      {renderFieldLabelRow(
                        'Nơi cấp CCCD *',
                        isFieldValid('text', partnerIdCardPlace).isValid,
                        'CCCD_INFO',
                        'cccdPlace'
                      )}
                      <input
                        type="text"
                        data-testid="po-labor-cccd-place-input"
                        value={partnerIdCardPlace}
                        onChange={(e) => setPartnerIdCardPlace(e.target.value)}
                        placeholder={DEFAULT_CCCD_ISSUE_PLACE}
                        className={`w-full px-3 py-2 rounded-lg border bg-white ${flaggedInputCls('CCCD_INFO')}`}
                      />
                      {renderFormatHint(isFieldValid('text', partnerIdCardPlace).errorHint)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Tải ảnh CCCD 2 mặt rồi bấm đọc. Máy đọc mã QR, nếu không được thì đọc chữ trên thẻ:
                    </span>
                    <button
                      type="button"
                      data-testid="po-labor-cccd-ocr-btn"
                      disabled={
                        isScanningCccd ||
                        (!cccdFrontFileRef.current &&
                          !cccdBackFileRef.current &&
                          !partnerIdCardFrontUrl &&
                          !partnerIdCardBackUrl)
                      }
                      onClick={() => void handleScanCccdWithGemini()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      {isScanningCccd ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Đang đọc thông tin từ ảnh CCCD...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>✨ AI Đọc dữ liệu từ ảnh CCCD</span>
                        </>
                      )}
                    </button>
                  </div>
                  {cccdOcrNotice && (
                    <div
                      className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 border ${
                        cccdOcrNotice.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      {cccdOcrNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                      )}
                      <span>{cccdOcrNotice.text}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700">
                          Ảnh CCCD mặt trước *
                        </span>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          <span>
                            {uploadingField === 'CCCD_FRONT'
                              ? 'Đang nén & tải...'
                              : partnerIdCardFrontUrl
                              ? 'Đổi ảnh'
                              : 'Tải ảnh'}
                          </span>
                          <input
                            type="file"
                            data-testid="po-labor-cccd-front-input"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleFileUpload(f, 'CCCD_FRONT');
                            }}
                          />
                        </label>
                      </div>
                      {partnerIdCardFrontUrl ? (
                        <img
                          src={partnerIdCardFrontUrl}
                          alt="CCCD Mặt trước"
                          className="h-40 w-full object-contain rounded border border-slate-200 bg-slate-50"
                        />
                      ) : (
                        <p className="text-[11px] text-rose-700">Chưa tải ảnh CCCD mặt trước.</p>
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700">
                          Ảnh CCCD mặt sau *
                        </span>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          <span>
                            {uploadingField === 'CCCD_BACK'
                              ? 'Đang nén & tải...'
                              : partnerIdCardBackUrl
                              ? 'Đổi ảnh'
                              : 'Tải ảnh'}
                          </span>
                          <input
                            type="file"
                            data-testid="po-labor-cccd-back-input"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleFileUpload(f, 'CCCD_BACK');
                            }}
                          />
                        </label>
                      </div>
                      {partnerIdCardBackUrl ? (
                        <img
                          src={partnerIdCardBackUrl}
                          alt="CCCD Mặt sau"
                          className="h-40 w-full object-contain rounded border border-slate-200 bg-slate-50"
                        />
                      ) : (
                        <p className="text-[11px] text-rose-700">Chưa tải ảnh CCCD mặt sau.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3. Scope, Value & Dynamic Contract Threshold */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold uppercase tracking-wider text-slate-700">
                {partnerType === 'LABOR'
                  ? '3. Bảng Hạng mục Công việc & Quy đổi Net → Gross (Thuế TNCN 10%)'
                  : '3. Phạm vi công việc & Giá trị Đơn đặt hàng (step 1 VNĐ)'}
              </p>
              <span
                data-testid="po-threshold-routing-badge"
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                  financialPreview.needsContract
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}
              >
                {partnerType === 'LABOR'
                  ? `Nhân công (Mọi giá trị) → Bắt buộc lập ${getContractTemplateLabel(partnerType)}`
                  : financialPreview.needsContract
                  ? `Tổng > 5.000.000đ → Tạo ${getContractTemplateLabel(partnerType)}`
                  : 'Tổng ≤ 5.000.000đ → Không lập HĐ, xuất thẳng PO PDF'}
              </span>
            </div>

            {partnerType === 'LABOR' && laborSummary ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-600">
                    Điền <strong>đơn giá Net</strong> hoặc <strong>thành tiền Net</strong> — ô còn lại tự tính theo khối lượng. Hệ thống tự quy đổi <strong>Thuế TNCN 10%</strong> và <strong>Giá trị Hợp đồng Gross</strong>.
                  </p>
                  <button
                    type="button"
                    data-testid="po-add-labor-item-btn"
                    onClick={handleAddLaborRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Thêm hạng mục công việc</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {laborRows.map((row, idx) => {
                    const computedItem = laborSummary.items[idx];
                    return (
                      <div
                        key={row.id}
                        data-testid={`po-labor-row-${idx}`}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              #{idx + 1} Tên hạng mục công việc *
                            </label>
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, { name: e.target.value })
                              }
                              placeholder="VD: Phá dỡ, chuyển trạc / Xây tường / Trát..."
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold"
                            />
                          </div>
                          {laborRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLaborRow(row.id)}
                              aria-label={`Xóa hạng mục ${idx + 1}`}
                              className="mt-4 p-1.5 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-start">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Khối lượng *
                            </label>
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              value={row.quantity}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, {
                                  quantity: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Đơn vị tính *
                            </label>
                            <input
                              type="text"
                              value={row.unit}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, { unit: e.target.value })
                              }
                              placeholder="m2, md, gói..."
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Đơn giá Net (VNĐ) *
                            </label>
                            <CurrencyInput
                              data-testid={`po-labor-unit-price-${idx}`}
                              value={row.unitPriceNet ?? laborUnitPriceFromNet(row.netAmount, row.quantity)}
                              onChangeValue={(val) =>
                                handleLaborRowChange(row.id, { unitPriceNet: val })
                              }
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Thành tiền Net (VNĐ) *
                            </label>
                            <CurrencyInput
                              data-testid={`po-labor-net-amount-${idx}`}
                              value={row.netAmount}
                              onChangeValue={(val) =>
                                handleLaborRowChange(row.id, { netAmount: val })
                              }
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-8">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Tiêu chí nghiệm thu (tự gợi ý, có thể chỉnh sửa)
                            </label>
                            <input
                              type="text"
                              value={row.acceptanceCriteria ?? ''}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, {
                                  acceptanceCriteria: e.target.value,
                                })
                              }
                              placeholder="Tiêu chí kiểm tra kỹ thuật khi nghiệm thu..."
                              className="w-full px-2.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                            />
                          </div>
                          <div className="sm:col-span-4 text-right text-[11px] font-mono-tabular text-slate-600 pt-3">
                            Đơn giá Gross:{' '}
                            <strong className="text-slate-900">
                              {formatVND(computedItem?.unitPriceGross ?? 0)}
                            </strong>{' '}
                            · Thành tiền Gross:{' '}
                            <strong className="text-slate-900">
                              {formatVND(computedItem?.grossAmount ?? 0)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Net -> TNCN 10% -> Gross Summary Banner */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5">
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-600">
                      Tổng tiền thực trả cho thợ (Net)
                    </span>
                    <span
                      data-testid="po-labor-total-net"
                      className="text-sm font-mono-tabular font-extrabold text-emerald-800"
                    >
                      {formatVND(laborSummary.totalNet)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-600">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Thuế TNCN (Miễn < 5 triệu — 0%)'
                        : 'Thuế TNCN 10% khấu trừ tại nguồn'}
                    </span>
                    <span
                      data-testid="po-labor-tncn-tax"
                      className={`text-sm font-mono-tabular font-bold ${
                        laborSummary.tncnTax === 0 ? 'text-emerald-700' : 'text-amber-900'
                      }`}
                    >
                      {formatVND(laborSummary.tncnTax)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-600">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Tổng giá trị HĐGKTG (Gross = Net)'
                        : 'Tổng giá trị HĐGKTG (Gross — ghi nhận KT-02)'}
                    </span>
                    <span
                      data-testid="po-labor-total-gross"
                      className="text-sm font-mono-tabular font-extrabold text-slate-900"
                    >
                      {formatVND(laborSummary.totalGross)}
                    </span>
                  </div>
                </div>

                <div>
                  {renderFieldLabelRow(
                    'Tóm tắt Phạm vi công việc trên PO / Hợp đồng *',
                    isFieldValid('text', workScope).isValid,
                    'WORK_SCOPE',
                    'workScopeLabor'
                  )}
                  <input
                    type="text"
                    required
                    value={workScope}
                    onChange={(e) => {
                      setWorkScopeTouched(true);
                      setWorkScope(e.target.value);
                    }}
                    placeholder="Tự động tổng hợp từ các hạng mục công việc bên trên..."
                    className={`w-full px-3 py-2 rounded-lg border font-semibold ${flaggedInputCls('WORK_SCOPE')}`}
                  />
                  {renderFormatHint(isFieldValid('text', workScope).errorHint)}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  {renderFieldLabelRow(
                    'Phạm vi công việc / Nội dung đặt hàng *',
                    isFieldValid('text', workScope).isValid,
                    'WORK_SCOPE',
                    'workScope'
                  )}
                  <input
                    type="text"
                    required
                    value={workScope}
                    onChange={(e) => setWorkScope(e.target.value)}
                    placeholder="VD: CUNG CẤP VÀ LẮP ĐẶT ĐỒ NỘI THẤT"
                    className={`w-full px-3 py-2 rounded-lg border font-semibold ${flaggedInputCls('WORK_SCOPE')}`}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá trị trước thuế (VNĐ) *
                  </label>
                  <CurrencyInput
                    required
                    value={preTaxAmount}
                    onChangeValue={setPreTaxAmount}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">VAT (%)</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={vatPercent}
                      onChange={(e) => setVatPercent(Number(e.target.value) || 0)}
                      className="w-20 px-2.5 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                    />
                    {[0, 8, 10].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setVatPercent(v)}
                        className={`px-2 py-2 rounded-lg border text-[11px] font-mono-tabular font-semibold cursor-pointer ${
                          vatPercent === v
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {v}%
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tổng giá trị sau VAT (VNĐ)
                  </label>
                  <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono-tabular font-extrabold text-slate-900 text-sm">
                    {formatVND(financialPreview.totalAmount)}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px]">
              {partnerType === 'LABOR' ? (
                <>
                  <span className="text-slate-500">Giá trị Hợp đồng Gross bằng chữ:</span>{' '}
                  <em className="font-semibold text-slate-900">
                    {financialPreview.totalInWords}
                  </em>
                </>
              ) : (
                <>
                  <span className="text-slate-500">Tiền VAT:</span>{' '}
                  <strong className="font-mono-tabular text-slate-800">
                    {formatVND(financialPreview.vatAmount)}
                  </strong>{' '}
                  · <span className="text-slate-500">Bằng chữ:</span>{' '}
                  <em className="font-semibold text-slate-900">
                    {financialPreview.totalInWords}
                  </em>
                </>
              )}
            </div>

            {canEditClientQuote && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá chào cho Chủ đầu tư (VNĐ — tùy chọn đối chiếu lãi/lỗ)
                  </label>
                  <CurrencyInput
                    value={clientQuotedAmount}
                    onChangeValue={setClientQuotedAmount}
                    placeholder="VD: 250.000.000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-semibold"
                  />
                </div>
                <div className="flex flex-col justify-center">
                  <span className="text-[11px] font-semibold text-slate-500">
                    Chênh lệch so với giá trị PO {partnerType === 'LABOR' ? 'Gross' : 'sau VAT'}
                  </span>
                  {clientQuotedAmount > 0 ? (
                    <span
                      className={`text-sm font-mono-tabular font-bold mt-1 ${
                        clientQuotedAmount >= financialPreview.totalAmount
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {clientQuotedAmount >= financialPreview.totalAmount
                        ? `Lãi dự kiến: +${formatVND(
                            clientQuotedAmount - financialPreview.totalAmount
                          )}`
                        : `Vượt giá chào CĐT: ${formatVND(
                            clientQuotedAmount - financialPreview.totalAmount
                          )}`}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400 mt-1">
                      Nhập giá chào CĐT để tự động hiển thị chênh lệch lãi/lỗ trên bảng PO.
                    </span>
                  )}
                </div>
              </div>
            )}

            {financialPreview.needsContract && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số Hợp đồng liên kết ({partnerType === 'LABOR' ? 'HĐGKTG' : 'HĐTC'})
                </label>
                <input
                  type="text"
                  data-testid="po-contract-number-input"
                  value={displayContractNumber}
                  onChange={(e) => {
                    setContractNumberTouched(true);
                    setContractNumber(e.target.value);
                  }}
                  placeholder={
                    partnerType === 'LABOR'
                      ? 'DDMMYYYY/HĐGKTG/NIKKOH-...'
                      : '2205/2026/HĐTC/NIKKOH - ...'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                />
              </div>
            )}

            {/* Nguồn chi: ĐNTT chuẩn vs Đã chi bằng Tạm ứng công trường */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900">
                <input
                  type="checkbox"
                  checked={isPaidFromAdvance}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIsPaidFromAdvance(checked);
                    if (checked && !linkedAdvanceId && openAdvances[0]) {
                      setLinkedAdvanceId(openAdvances[0].id);
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>
                  Đã thanh toán bằng nguồn Tạm ứng công trường (KHÔNG lập ĐNTT, đối trừ Hoàn ứng)
                </span>
              </label>

              {isPaidFromAdvance && (
                <div>
                  <label className="block text-[11px] font-semibold text-blue-950 mb-1">
                    Trừ vào khoản tạm ứng nào: *
                  </label>
                  {openAdvances.length === 0 && !linkedAdvanceId ? (
                    <p className="text-[11px] text-rose-700 font-semibold">
                      Chưa có khoản tạm ứng nào đã giải ngân để liên kết.
                    </p>
                  ) : (
                    <select
                      value={linkedAdvanceId}
                      onChange={(e) => setLinkedAdvanceId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-blue-300 bg-white text-slate-900 font-semibold"
                    >
                      <option value="">-- Chọn hồ sơ tạm ứng công trường --</option>
                      {allSyncedAdvances
                        .filter(
                          (adv) =>
                            adv.status === 'DISBURSED_OPEN' ||
                            adv.status === 'SETTLEMENT_SUBMITTED' ||
                            adv.id === linkedAdvanceId
                        )
                        .map((adv) => {
                          const summary = computeAdvanceReconciliation(adv, project);
                          const holder = adv.holderName || adv.createdByName;
                          return (
                            <option key={adv.id} value={adv.id}>
                              {adv.description} ({holder} · Tạm ứng:{' '}
                              {formatVND(adv.disbursedAmount ?? adv.requestedAmount)} · Còn lại:{' '}
                              {formatVND(summary.surplusAmount)})
                            </option>
                          );
                        })}
                    </select>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 4. Installments & Final Settlement */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold uppercase tracking-wider text-slate-700">
                  4. Các đợt Tạm ứng / Thanh toán &amp; Quyết toán cuối cùng
                </p>
                <p className="text-[11px] text-slate-500">
                  Khi bổ sung các đợt thanh toán / tạm ứng tiếp theo, Số PO gốc vẫn giữ nguyên không đổi.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddInstallment}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Thêm đợt thanh toán</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {financialPreview.installments.map((inst) => (
                <div
                  key={inst.id}
                  className={`rounded-lg border p-3 space-y-2 ${
                    inst.isPaid
                      ? 'border-emerald-200 bg-emerald-50/60'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Tên đợt
                      </label>
                      <input
                        type="text"
                        disabled={inst.isPaid}
                        value={inst.label}
                        onChange={(e) =>
                          handleInstallmentChange(inst.id, { label: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold disabled:bg-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Tỷ lệ (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.1}
                        disabled={inst.isPaid}
                        value={inst.percent}
                        onChange={(e) =>
                          handleInstallmentChange(inst.id, {
                            percent: Number(e.target.value) || 0,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular disabled:bg-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Số tiền thanh toán (VNĐ)
                      </label>
                      <CurrencyInput
                        disabled={inst.isPaid}
                        value={inst.computedAmount}
                        onChangeValue={(val) =>
                          handleInstallmentChange(inst.id, { amount: val })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold disabled:bg-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                        Điều kiện thanh toán
                      </label>
                      <input
                        type="text"
                        disabled={inst.isPaid}
                        value={inst.dueCondition}
                        onChange={(e) =>
                          handleInstallmentChange(inst.id, {
                            dueCondition: e.target.value,
                          })
                        }
                        placeholder="Hồ sơ nghiệm thu / VAT..."
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white disabled:bg-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-1 flex items-end justify-end">
                      {inst.isPaid ? (
                        <span
                          title="Đợt đã thanh toán (bị khóa)"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-700 text-white text-[10px] font-bold"
                        >
                          <Lock className="w-3 h-3" />
                          Đã chi
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRemoveInstallment(inst.id)}
                          aria-label={`Xóa ${inst.label}`}
                          className="p-1.5 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-600 italic">
                        Bằng chữ: <strong>{inst.amountInWords}</strong>
                      </span>
                      {inst.isRemainderSplit && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                          Tách phần còn lại
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isPaidFromAdvance && onOpenPaymentRequest && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveAndOpenDntt(inst.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          <span>
                            {inst.isRemainderSplit && !inst.isPaid
                              ? `Lập ĐNTT phần còn lại (${formatVND(inst.computedAmount)})`
                              : `Lập / Xem ĐNTT Đợt ${
                                  financialPreview.installments.findIndex((x) => x.id === inst.id) + 1
                                }`}
                          </span>
                        </button>
                      )}
                      {isPaidFromAdvance && (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-900 text-[10px] font-bold">
                          <Lock className="w-3 h-3" />
                          Đã chi bằng Tạm ứng — KHÔNG lập ĐNTT
                        </span>
                      )}
                      {inst.isPaid ? (
                        <div className="inline-flex flex-wrap items-center gap-2">
                          <PaidRedStamp
                            paidDate={inst.paidDate}
                            voucherNumber={inst.voucherNumber}
                            size="sm"
                          />
                          {inst.paidByName && (
                            <span className="text-[11px] text-slate-600">
                              ({inst.paidByName})
                            </span>
                          )}
                        </div>
                      ) : (
                        editingPo &&
                        canConfirmPaid &&
                        onMarkInstallmentPaid && (
                          <button
                            type="button"
                            data-testid={`po-inst-confirm-paid-btn-${inst.id}`}
                            onClick={() => {
                              setConfirmingInstError(null);
                              setPayDateInput(todayIso);
                              setPayVoucherInput('');
                              setConfirmingInstId(inst.id);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Xác nhận đã chi
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Final Settlement Row */}
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900">
                <input
                  type="checkbox"
                  checked={hasFinalSettlement}
                  onChange={(e) => {
                    setHasFinalSettlement(e.target.checked);
                    if (e.target.checked && finalSettlementAmount === 0) {
                      setFinalSettlementAmount(financialPreview.totalAmount);
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>Ghi nhận Giá trị Quyết toán cuối cùng (bao gồm VAT)</span>
              </label>

              {hasFinalSettlement && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Giá trị quyết toán (VNĐ)
                    </label>
                    <CurrencyInput
                      value={finalSettlementAmount}
                      onChangeValue={setFinalSettlementAmount}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Đã thanh toán</span>
                    <span className="font-mono-tabular font-bold text-emerald-700 text-sm">
                      {formatVND(financialPreview.paidTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Giữ lại bảo hành</span>
                    <span className="font-mono-tabular font-bold text-slate-800 text-sm">
                      {formatVND(financialPreview.warrantyRetentionAmount)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">
                      Còn lại phải thanh toán
                    </span>
                    <span className="font-mono-tabular font-extrabold text-amber-800 text-sm">
                      {formatVND(financialPreview.finalSettlementRemainingPayable)}
                    </span>
                    <span className="block text-[10px] italic text-slate-600">
                      {numberToVietnameseWords(
                        financialPreview.finalSettlementRemainingPayable
                      )}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 5. Bank, Dates & Warranty */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="font-bold uppercase tracking-wider text-slate-700">
              5. Tài khoản Ngân hàng, Tiến độ &amp; Bảo hành
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                {renderFieldLabelRow(
                  <>Số tài khoản (SỐ TK) {partnerType === 'LABOR' ? '*' : ''}</>,
                  isFieldValid('bankAccount', bankAccountNumber).isValid,
                  'BANK_INFO',
                  'bankAccount'
                )}
                <input
                  type="text"
                  data-testid="po-bank-account-input"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="040 100..."
                  className={`w-full px-3 py-2 rounded-lg border font-mono-tabular ${flaggedInputCls('BANK_INFO')}`}
                />
                {renderFormatHint(isFieldValid('bankAccount', bankAccountNumber).errorHint)}
              </div>
              <div>
                {renderFieldLabelRow(
                  <>Tại Ngân hàng (TẠI NH) {partnerType === 'LABOR' ? '*' : ''}</>,
                  isFieldValid('text', bankName).isValid,
                  'BANK_INFO',
                  'bankName'
                )}
                <input
                  type="text"
                  data-testid="po-bank-name-input"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="VIETCOMBANK - CN..."
                  className={`w-full px-3 py-2 rounded-lg border ${flaggedInputCls('BANK_INFO')}`}
                />
                {renderFormatHint(isFieldValid('text', bankName).errorHint)}
              </div>
              <div>
                {renderFieldLabelRow(
                  <>Tên chủ tài khoản (TÊN TK) {partnerType === 'LABOR' ? '*' : ''}</>,
                  isFieldValid('text', bankAccountHolder).isValid,
                  'BANK_INFO',
                  'bankHolder'
                )}
                <input
                  type="text"
                  data-testid="po-bank-holder-input"
                  value={bankAccountHolder}
                  onChange={(e) => {
                    setBankHolderTouched(true);
                    setBankAccountHolder(e.target.value);
                  }}
                  placeholder="TÊN CHỦ TÀI KHOẢN"
                  className={`w-full px-3 py-2 rounded-lg border uppercase ${flaggedInputCls('BANK_INFO')}`}
                />
                {renderFormatHint(isFieldValid('text', bankAccountHolder).errorHint)}
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ngày bắt đầu
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Ngày kết thúc
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Thời hạn bảo hành (tháng)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={warrantyMonths}
                  onChange={(e) =>
                    setWarrantyMonths(Math.max(0, Math.round(Number(e.target.value) || 0)))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Chế độ Giữ lại bảo hành
                </label>
                <select
                  value={warrantyMode}
                  onChange={(e) => setWarrantyMode(e.target.value as PoWarrantyMode)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="RETENTION">Giữ lại % giá trị hợp đồng (tiền mặt)</option>
                  <option value="BANK_GUARANTEE">Bảo lãnh ngân hàng</option>
                  <option value="NONE">Không giữ lại bảo hành</option>
                </select>
              </div>
              {warrantyMode === 'RETENTION' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tỷ lệ giữ lại (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={warrantyRetentionPercent}
                    onChange={(e) =>
                      setWarrantyRetentionPercent(Number(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              )}
              <div className="sm:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">
                  Ghi chú điều khoản bổ sung (tùy chọn)
                </label>
                <input
                  type="text"
                  value={termsNote}
                  onChange={(e) => setTermsNote(e.target.value)}
                  placeholder="Lưu ý giao hàng, hóa đơn GTGT, địa điểm tập kết..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>
          </div>
        </div>

  );

  if (embedded) {
    return (
      <div data-testid="purchase-order-form-embedded" className="w-full">
        {editingPo && editingPo.editHistory.length > 0 && (
          <div className="px-4 sm:px-5 pt-3 flex items-center justify-end bg-white">
            <button
              type="button"
              onClick={() => setShowAuditHistory((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Lịch sử sửa PO ({editingPo.editHistory.length})</span>
            </button>
          </div>
        )}
        {embeddedBody}
      </div>
    );
  }

  return (
    <div
      data-testid="purchase-order-form-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Lập hoặc chỉnh sửa Đơn đặt hàng (PO)"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/65 p-3 sm:p-5 overflow-y-auto"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold">
                {editingPo
                  ? `Cập nhật Đơn đặt hàng: ${formatPoDisplayNumber(editingPo.poNumber, editingPo.revision)}`
                  : 'Lập Đơn đặt hàng (Purchase Order - PO) mới'}
              </h3>
              {editingPo && (
                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] font-mono-tabular text-amber-300">
                  {editingPo.status === 'COMPLETED' ? 'Đã hoàn thành' : 'Bản nháp'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 truncate mt-0.5">
              Dự án: {project.code} · {project.name}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {editingPo && editingPo.editHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAuditHistory((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-semibold cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                <span>Lịch sử ({editingPo.editHistory.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng biểu mẫu PO"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        {embeddedBody}

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit('SAVE')}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Lưu PO (Nháp / Cập nhật)
            </button>
            {onCompletePo && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit('COMPLETE')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Hoàn thành PO</span>
              </button>
            )}
            {onOpenPrintPreview && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit('PRINT')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Xem &amp; Xuất PO PDF</span>
              </button>
            )}
            {financialPreview.needsContract && onOpenLinkedContract && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit('CONTRACT')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {partnerType === 'LABOR' ? 'Tạo HĐGKTG' : 'Tạo HĐTC'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Popup cảnh báo xác nhận chống bấm nhầm cho Kế toán khi chi trực tiếp từng đợt trên PO */}
      {(() => {
        const targetInst = confirmingInstId
          ? financialPreview.installments.find((i) => i.id === confirmingInstId) ??
            installments.find((i) => i.id === confirmingInstId)
          : null;
        if (!targetInst || !editingPo) return null;
        const amt = Number(
          'computedAmount' in targetInst
            ? targetInst.computedAmount
            : targetInst.amount
        ) || 0;
        return (
          <AccountantPaymentConfirmModal
            isOpen={Boolean(confirmingInstId)}
            busy={confirmingInstBusy}
            error={confirmingInstError}
            info={{
              partnerName: partnerName || editingPo.partnerName,
              poNumber: formatPoDisplayNumber(editingPo.poNumber, editingPo.revision),
              installmentLabel: targetInst.label,
              amount: amt,
              bankAccountNumber: bankAccountNumber || editingPo.bankAccountNumber,
              bankName: bankName || editingPo.bankName,
              beneficiaryName: bankAccountHolder || editingPo.bankAccountHolder,
              initialPaidDate: payDateInput || todayIso,
              initialVoucherNumber: payVoucherInput,
              allowEditDateAndVoucher: true,
            }}
            onCancel={() => {
              setConfirmingInstId(null);
              setConfirmingInstError(null);
            }}
            onConfirm={(res) =>
              void handleConfirmInstallmentPaid(targetInst.id, res)
            }
          />
        );
      })()}
    </div>
  );
};
