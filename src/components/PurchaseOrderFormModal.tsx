import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  FileText,
  History,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  FieldPoProposal,
  PoPartnerType,
  PoPaymentInstallment,
  PoWarrantyMode,
  Project,
  ProjectContractor,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  computePoFinancials,
  formatPoDisplayNumber,
  getContractTemplateLabel,
  getPartnerTypeLabel,
  needsFormalContract,
  suggestContractNumber,
  suggestPartnerCode,
  suggestPoNumber,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import { canMarkPoInstallmentPaid } from '../utils/permissions';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { getDisbursedOpenAdvancesForUser } from '../utils/siteSupervisorWorkflow';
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
import { CurrencyInput } from './CurrencyInput';

interface PurchaseOrderFormModalProps {
  project: Project;
  currentUser: UserAccount;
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
}

export const PurchaseOrderFormModal: React.FC<PurchaseOrderFormModalProps> = ({
  project,
  currentUser,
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
}) => {
  const existingPos = project.purchaseOrders ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const canConfirmPaid = canMarkPoInstallmentPaid(currentUser, project);
  const openAdvances = useMemo(
    () => getDisbursedOpenAdvancesForUser(project),
    [project]
  );

  const isNewBlankPo = !editingPo && !prefillContractor && !prefillFieldProposal;
  const draftKey = buildProjectDraftKey('po_form', project.id);
  const savedDraft = useMemo(
    () =>
      isNewBlankPo
        ? readProjectFormDraft<{
            partnerType?: PoPartnerType;
            partnerCode?: string;
            partnerName?: string;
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
        (savedDraft.partnerName || savedDraft.workScope || savedDraft.preTaxAmount)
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
      : 'NCC');

  const [partnerType, setPartnerType] = useState<PoPartnerType>(initialPartnerType);
  const [partnerCode, setPartnerCode] = useState<string>(initialPartnerCode);
  const [partnerCodeTouched, setPartnerCodeTouched] = useState<boolean>(
    Boolean(editingPo || savedDraft?.partnerCode)
  );
  const [partnerName, setPartnerName] = useState<string>(initialPartnerName);
  const [partnerAttention, setPartnerAttention] = useState<string>(
    editingPo?.partnerAttention ??
      prefillContractor?.contactPerson ??
      savedDraft?.partnerAttention ??
      ''
  );
  const [partnerAddress, setPartnerAddress] = useState<string>(
    editingPo?.partnerAddress ?? savedDraft?.partnerAddress ?? ''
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
  const [partnerTaxCode, setPartnerTaxCode] = useState<string>(
    editingPo?.partnerTaxCode ?? savedDraft?.partnerTaxCode ?? ''
  );
  const [partnerRepName, setPartnerRepName] = useState<string>(
    editingPo?.partnerRepName ?? savedDraft?.partnerRepName ?? ''
  );
  const [partnerRepTitle, setPartnerRepTitle] = useState<string>(
    editingPo?.partnerRepTitle ?? savedDraft?.partnerRepTitle ?? 'Giám đốc'
  );
  const [partnerIdCard, setPartnerIdCard] = useState<string>(
    editingPo?.partnerIdCard ??
      prefillFieldProposal?.idCardNumber ??
      savedDraft?.partnerIdCard ??
      ''
  );
  const [partnerIdCardDate, setPartnerIdCardDate] = useState<string>(
    editingPo?.partnerIdCardDate ?? savedDraft?.partnerIdCardDate ?? ''
  );
  const [partnerIdCardPlace, setPartnerIdCardPlace] = useState<string>(
    editingPo?.partnerIdCardPlace ?? savedDraft?.partnerIdCardPlace ?? ''
  );
  const [partnerIdCardFrontUrl, setPartnerIdCardFrontUrl] = useState<string | undefined>(
    editingPo?.partnerIdCardFrontUrl ?? prefillFieldProposal?.idCardFrontUrl
  );
  const [partnerIdCardBackUrl, setPartnerIdCardBackUrl] = useState<string | undefined>(
    editingPo?.partnerIdCardBackUrl ?? prefillFieldProposal?.idCardBackUrl
  );

  const [poDate, setPoDate] = useState<string>(editingPo?.poDate ?? todayIso);
  const [poSeqOverride, setPoSeqOverride] = useState<string>(
    String(existingPos.length).padStart(2, '0')
  );
  const [refText, setRefText] = useState<string>(
    editingPo?.refText ?? savedDraft?.refText ?? ''
  );
  const [refAttachmentUrl, setRefAttachmentUrl] = useState<string | undefined>(
    editingPo?.refAttachmentUrl
  );
  const [refAttachmentName, setRefAttachmentName] = useState<string | undefined>(
    editingPo?.refAttachmentName
  );

  const [workScope, setWorkScope] = useState<string>(
    editingPo?.workScope ??
      prefillFieldProposal?.workScope ??
      prefillContractor?.trade ??
      savedDraft?.workScope ??
      ''
  );
  const [preTaxAmount, setPreTaxAmount] = useState<number>(
    editingPo?.preTaxAmount ??
      prefillFieldProposal?.amount ??
      prefillContractor?.quotedAmount ??
      savedDraft?.preTaxAmount ??
      0
  );
  const [vatPercent, setVatPercent] = useState<number>(
    editingPo?.vatPercent ??
      (prefillFieldProposal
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
  const [isPaidFromAdvance, setIsPaidFromAdvance] = useState<boolean>(
    Boolean(editingPo?.isPaidFromAdvance ?? prefillFieldProposal?.isPaidFromAdvance)
  );
  const [linkedAdvanceId, setLinkedAdvanceId] = useState<string>(
    editingPo?.linkedAdvanceId ?? prefillFieldProposal?.linkedAdvanceId ?? ''
  );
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
    editingPo?.bankAccountNumber ?? savedDraft?.bankAccountNumber ?? ''
  );
  const [bankName, setBankName] = useState<string>(
    editingPo?.bankName ?? savedDraft?.bankName ?? ''
  );
  const [bankAccountHolder, setBankAccountHolder] = useState<string>(
    editingPo?.bankAccountHolder ?? savedDraft?.bankAccountHolder ?? ''
  );
  const [startDate, setStartDate] = useState<string>(
    editingPo?.startDate ?? project.startDate ?? todayIso
  );
  const [endDate, setEndDate] = useState<string>(
    editingPo?.endDate ?? project.endDate ?? todayIso
  );
  const [warrantyMode, setWarrantyMode] = useState<PoWarrantyMode>(
    editingPo?.warrantyMode ?? 'RETENTION'
  );
  const [warrantyRetentionPercent, setWarrantyRetentionPercent] = useState<number>(
    editingPo?.warrantyRetentionPercent ?? 5
  );
  const [warrantyMonths, setWarrantyMonths] = useState<number>(
    editingPo?.warrantyMonths ?? 12
  );
  const [termsNote, setTermsNote] = useState<string>(
    editingPo?.termsNote ?? savedDraft?.termsNote ?? ''
  );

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
      !bankAccountNumber
    ) {
      return;
    }
    writeProjectFormDraft(draftKey, {
      partnerType,
      partnerCode,
      partnerName,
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
    setPartnerType(allowedTypes[0]);
    setPartnerCode('NCC');
    setPartnerCodeTouched(false);
    setPartnerName('');
    setPartnerAttention('');
    setPartnerAddress('');
    setPartnerEmail('');
    setPartnerMobile('');
    setPartnerTaxCode('');
    setPartnerRepName('');
    setPartnerRepTitle('Giám đốc');
    setPartnerIdCard('');
    setPartnerIdCardDate('');
    setPartnerIdCardPlace('');
    setRefText('');
    setWorkScope('');
    setPreTaxAmount(0);
    setVatPercent(8);
    setClientQuotedAmount(0);
    setBankAccountNumber('');
    setBankName('');
    setBankAccountHolder('');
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

  const financialPreview = useMemo(
    () =>
      computePoFinancials({
        preTaxAmount,
        vatPercent,
        partnerType,
        installments,
        finalSettlementAmount: hasFinalSettlement ? finalSettlementAmount : undefined,
        warrantyMode,
        warrantyRetentionPercent,
      }),
    [
      preTaxAmount,
      vatPercent,
      partnerType,
      installments,
      hasFinalSettlement,
      finalSettlementAmount,
      warrantyMode,
      warrantyRetentionPercent,
    ]
  );

  const effectiveSuggestedContractNo = useMemo(() => {
    if (!needsFormalContract(financialPreview.totalAmount)) return '';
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
    if (!bankAccountHolder && val.trim()) {
      setBankAccountHolder(val.trim().toUpperCase());
    }
  };

  const handlePartnerTypeChange = (nextType: PoPartnerType) => {
    setPartnerType(nextType);
    if (!partnerCodeTouched && !editingPo && partnerName.trim()) {
      setPartnerCode(suggestPartnerCode(partnerName, nextType));
    }
    if (nextType === 'LABOR' && vatPercent === 8) {
      setVatPercent(0);
    }
  };

  const handleFileUpload = async (
    file: File,
    field: 'REF' | 'CCCD_FRONT' | 'CCCD_BACK'
  ) => {
    setUploadingField(field);
    setErrorMsg(null);
    const res = await uploadFileToNikkohStorage(file, 'purchase-orders', project.id);
    setUploadingField(null);
    if (!res.ok || !res.publicUrl) {
      setErrorMsg(res.error || 'Không thể tải tệp lên Supabase Storage.');
      return;
    }
    if (field === 'REF') {
      setRefAttachmentUrl(res.publicUrl);
      setRefAttachmentName(res.fileName || file.name);
    } else if (field === 'CCCD_FRONT') {
      setPartnerIdCardFrontUrl(res.publicUrl);
    } else {
      setPartnerIdCardBackUrl(res.publicUrl);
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
    poDate,
    partnerType,
    partnerCode: partnerCode.trim().toUpperCase(),
    partnerName,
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
    workScope,
    preTaxAmount,
    vatPercent,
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
    isPaidFromAdvance,
    linkedAdvanceId: isPaidFromAdvance ? linkedAdvanceId || undefined : undefined,
    linkedFieldProposalId,
  });

  const handleSubmit = async (
    action: 'SAVE' | 'COMPLETE' | 'PRINT' | 'CONTRACT'
  ) => {
    setErrorMsg(null);
    setSaving(true);
    const res = await onSave(buildPayload());
    if (!res.ok || !res.purchaseOrder) {
      setSaving(false);
      setErrorMsg(res.error || 'Không thể lưu Đơn đặt hàng (PO).');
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

  const handleConfirmInstallmentPaid = async (instId: string) => {
    if (!editingPo || !onMarkInstallmentPaid) return;
    setErrorMsg(null);
    const res = await onMarkInstallmentPaid(
      editingPo.id,
      instId,
      payDateInput || todayIso,
      payVoucherInput
    );
    if (res && res.ok === false) {
      setErrorMsg(res.error || 'Không thể xác nhận thanh toán đợt chi.');
      return;
    }
    setInstallments((prev) =>
      prev.map((i) =>
        i.id === instId
          ? {
              ...i,
              isPaid: true,
              paidDate: payDateInput || todayIso,
              voucherNumber: payVoucherInput.trim(),
              paidByName: currentUser.name,
            }
          : i
      )
    );
    setPayingInstId(null);
    setPayVoucherInput('');
  };

  const isEditedAfterCompletion =
    Boolean(editingPo) &&
    editingPo!.status === 'COMPLETED' &&
    editingPo!.postCompletionEditedFields.length > 0;

  const handleSaveAndOpenDntt = async (installmentId: string) => {
    if (!onOpenPaymentRequest) return;
    setErrorMsg(null);
    setSaving(true);
    const res = await onSave(buildPayload());
    setSaving(false);
    if (!res.ok || !res.purchaseOrder) {
      setErrorMsg(res.error || 'Không thể lưu PO trước khi mở ĐNTT.');
      return;
    }
    onOpenPaymentRequest(res.purchaseOrder, installmentId);
  };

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
        <div className="p-5 overflow-y-auto space-y-5 text-xs">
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
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 font-semibold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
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

          {isEditedAfterCompletion && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">PO này đã có chỉnh sửa sau khi Hoàn thành</p>
                <p className="text-[11px] mt-0.5">
                  Các mục đã thay đổi đang được tô vàng trên bản in PDF. Bấm &quot;Hoàn thành&quot; sau khi rà soát để xác nhận bản chính thức mới.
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
                <label className="block font-semibold text-slate-700 mb-1">
                  Đính kèm Báo giá có xác nhận (PDF / Ảnh)
                </label>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingField === 'REF' ? 'Đang tải...' : 'Tải file báo giá'}
                    </span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileUpload(f, 'REF');
                      }}
                    />
                  </label>
                  {refAttachmentUrl ? (
                    <a
                      href={refAttachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 font-semibold hover:underline truncate"
                    >
                      {refAttachmentName || 'Xem báo giá đính kèm'}
                    </a>
                  ) : (
                    <span className="text-slate-400">Chưa đính kèm file</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 2. Partner Details */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <p className="font-bold uppercase tracking-wider text-slate-700">
              2. Thông tin Đối tác / {getPartnerTypeLabel(partnerType)}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  {partnerType === 'LABOR'
                    ? 'Họ và tên Tổ trưởng / Cá nhân nhận khoán *'
                    : 'Tên Nhà cung cấp / Nhà thầu phụ *'}
                </label>
                <input
                  type="text"
                  required
                  value={partnerName}
                  onChange={(e) => handlePartnerNameChange(e.target.value)}
                  placeholder={
                    partnerType === 'LABOR'
                      ? 'VD: Nguyễn Văn A'
                      : 'VD: CÔNG TY CP SẢN XUẤT THƯƠNG MẠI NỘI THẤT TAV'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Người liên hệ (Attention)
                </label>
                <input
                  type="text"
                  value={partnerAttention}
                  onChange={(e) => setPartnerAttention(e.target.value)}
                  placeholder="VD: Mr Thắng"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số điện thoại (Mobile)
                </label>
                <input
                  type="text"
                  value={partnerMobile}
                  onChange={(e) => setPartnerMobile(e.target.value)}
                  placeholder="0904..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={partnerEmail}
                  onChange={(e) => setPartnerEmail(e.target.value)}
                  placeholder="contact@partner.vn"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {partnerType === 'LABOR' ? 'Mã số thuế cá nhân (nếu có)' : 'Mã số thuế / ĐKDN'}
                </label>
                <input
                  type="text"
                  value={partnerTaxCode}
                  onChange={(e) => setPartnerTaxCode(e.target.value)}
                  placeholder="010xxxxxxx"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  {partnerType === 'LABOR' ? 'Địa chỉ cư trú' : 'Địa chỉ doanh nghiệp'}
                </label>
                <input
                  type="text"
                  value={partnerAddress}
                  onChange={(e) => setPartnerAddress(e.target.value)}
                  placeholder="Địa chỉ xuất hóa đơn / cư trú..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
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
                <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-3">
                  <p className="font-bold text-amber-900">
                    Thông tin Căn cước công dân (Bắt buộc cho Nhân công để lập HĐGKTG)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Số CCCD / Định danh cá nhân *
                      </label>
                      <input
                        type="text"
                        required
                        value={partnerIdCard}
                        onChange={(e) => setPartnerIdCard(e.target.value)}
                        placeholder="0010xxxxxxxx"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Ngày cấp CCCD
                      </label>
                      <input
                        type="text"
                        value={partnerIdCardDate}
                        onChange={(e) => setPartnerIdCardDate(e.target.value)}
                        placeholder="DD/MM/YYYY"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Nơi cấp CCCD
                      </label>
                      <input
                        type="text"
                        value={partnerIdCardPlace}
                        onChange={(e) => setPartnerIdCardPlace(e.target.value)}
                        placeholder="Cục CSQLHC về TTXH"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700">Ảnh CCCD mặt trước</span>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          <span>
                            {uploadingField === 'CCCD_FRONT' ? 'Đang tải...' : 'Tải ảnh'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleFileUpload(f, 'CCCD_FRONT');
                            }}
                          />
                        </label>
                      </div>
                      {partnerIdCardFrontUrl && (
                        <img
                          src={partnerIdCardFrontUrl}
                          alt="CCCD Mặt trước"
                          className="h-24 w-full object-contain rounded border border-slate-200 bg-slate-50"
                        />
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-700">Ảnh CCCD mặt sau</span>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-50 font-semibold cursor-pointer">
                          <Upload className="w-3 h-3" />
                          <span>
                            {uploadingField === 'CCCD_BACK' ? 'Đang tải...' : 'Tải ảnh'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleFileUpload(f, 'CCCD_BACK');
                            }}
                          />
                        </label>
                      </div>
                      {partnerIdCardBackUrl && (
                        <img
                          src={partnerIdCardBackUrl}
                          alt="CCCD Mặt sau"
                          className="h-24 w-full object-contain rounded border border-slate-200 bg-slate-50"
                        />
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
                3. Phạm vi công việc &amp; Giá trị Đơn đặt hàng (step 1 VNĐ)
              </p>
              <span
                data-testid="po-threshold-routing-badge"
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                  financialPreview.needsContract
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}
              >
                {financialPreview.needsContract
                  ? `Tổng > 5.000.000đ → Tạo ${getContractTemplateLabel(partnerType)}`
                  : 'Tổng ≤ 5.000.000đ → Không lập HĐ, xuất thẳng PO PDF'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">
                  Phạm vi công việc / Nội dung đặt hàng *
                </label>
                <input
                  type="text"
                  required
                  value={workScope}
                  onChange={(e) => setWorkScope(e.target.value)}
                  placeholder="VD: CUNG CẤP VÀ LẮP ĐẶT ĐỒ NỘI THẤT"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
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

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px]">
              <span className="text-slate-500">Tiền VAT:</span>{' '}
              <strong className="font-mono-tabular text-slate-800">
                {formatVND(financialPreview.vatAmount)}
              </strong>{' '}
              · <span className="text-slate-500">Bằng chữ:</span>{' '}
              <em className="font-semibold text-slate-900">
                {financialPreview.totalInWords}
              </em>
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
                    Chênh lệch so với giá trị PO sau VAT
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
                  value={displayContractNumber}
                  onChange={(e) => {
                    setContractNumberTouched(true);
                    setContractNumber(e.target.value);
                  }}
                  placeholder="2205/2026/HĐTC/NIKKOH - ..."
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
                    Khoản Tạm ứng công trường liên kết *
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
                      <option value="">-- Chọn khoản tạm ứng --</option>
                      {(project.siteAdvances ?? [])
                        .filter(
                          (adv) =>
                            adv.status === 'DISBURSED_OPEN' ||
                            adv.status === 'SETTLEMENT_SUBMITTED' ||
                            adv.id === linkedAdvanceId
                        )
                        .map((adv) => (
                          <option key={adv.id} value={adv.id}>
                            {adv.description} ({adv.createdByName} · Tạm ứng:{' '}
                            {formatVND(adv.disbursedAmount ?? adv.requestedAmount)})
                          </option>
                        ))}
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
                        <span className="text-emerald-800 font-semibold font-mono-tabular">
                          Đã chi ngày {formatDateVN(inst.paidDate || '')}
                          {inst.voucherNumber ? ` · CT: ${inst.voucherNumber}` : ''}
                          {inst.paidByName ? ` · ${inst.paidByName}` : ''}
                        </span>
                      ) : (
                        editingPo &&
                        canConfirmPaid &&
                        onMarkInstallmentPaid && (
                          <>
                            {payingInstId === inst.id ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="date"
                                  value={payDateInput}
                                  onChange={(e) => setPayDateInput(e.target.value)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white font-mono-tabular"
                                />
                                <input
                                  type="text"
                                  value={payVoucherInput}
                                  onChange={(e) => setPayVoucherInput(e.target.value)}
                                  placeholder="Số UNC / Chứng từ"
                                  className="px-2 py-1 rounded border border-slate-300 bg-white"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmInstallmentPaid(inst.id)}
                                  className="px-2.5 py-1 rounded bg-emerald-700 text-white font-semibold cursor-pointer"
                                >
                                  Lưu đã chi
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPayingInstId(null)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayingInstId(inst.id);
                                  setPayDateInput(todayIso);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 font-semibold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Xác nhận đã chi
                              </button>
                            )}
                          </>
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
                <label className="block font-semibold text-slate-700 mb-1">
                  Số tài khoản (SỐ TK)
                </label>
                <input
                  type="text"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="040 100..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tại Ngân hàng (TẠI NH)
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="VIETCOMBANK - CN..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tên chủ tài khoản (TÊN TK)
                </label>
                <input
                  type="text"
                  value={bankAccountHolder}
                  onChange={(e) => setBankAccountHolder(e.target.value)}
                  placeholder="TÊN CHỦ TÀI KHOẢN"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 uppercase"
                />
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

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            Hủy
          </button>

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
    </div>
  );
};
