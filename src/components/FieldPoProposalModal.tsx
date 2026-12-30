import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DirectoryPartner,
  FieldPoProposal,
  FieldPoProposalTargetType,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  computeAdvanceReconciliation,
  type CreateFieldPoProposalPayload,
  getDisbursedOpenAdvancesForProject,
} from '../utils/siteSupervisorWorkflow';
import {
  buildWorkScopeSummaryFromLaborItems,
  calculateLaborNetToGross,
  DEFAULT_CCCD_ISSUE_PLACE,
  LaborWorkItemInput,
  laborUnitPriceFromNet,
  suggestAcceptanceCriteria,
  syncLaborUnitPriceAndNet,
  validateLaborPoFields,
} from '../utils/purchaseOrders';
import {
  buildProjectDraftKey,
  clearProjectFormDraft,
  readProjectFormDraft,
  writeProjectFormDraft,
} from '../utils/formDraftStorage';
import { CurrencyInput } from './CurrencyInput';
import { PartnerAutocompleteInput } from './PartnerAutocompleteInput';
import { extractCccdFromImages } from '../services/cccdOcrService';
import { extractQuotationFromFile } from '../services/quotationOcrService';
import { normalizeCccdDateToVN } from '../utils/cccdOcr';

interface FieldPoProposalModalProps {
  project: Project;
  currentUser: UserAccount;
  partnerDirectory?: DirectoryPartner[];
  editingProposal?: FieldPoProposal | null;
  onClose: () => void;
  onSubmit: (
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

interface DraftLaborRow extends LaborWorkItemInput {
  id: string;
  criteriaTouched?: boolean;
}

const createEmptyLaborRow = (idx: number): DraftLaborRow => ({
  id: `fpo-item-${Date.now()}-${idx}`,
  name: '',
  quantity: 1,
  unit: 'm2',
  acceptanceCriteria: '',
  unitPriceNet: 0,
  netAmount: 0,
  criteriaTouched: false,
});

export const FieldPoProposalModal: React.FC<FieldPoProposalModalProps> = ({
  project,
  currentUser,
  partnerDirectory = [],
  editingProposal = null,
  onClose,
  onSubmit,
}) => {
  const isEditMode = Boolean(editingProposal);
  const openAdvances = useMemo(
    () => getDisbursedOpenAdvancesForProject(project, currentUser.id),
    [project, currentUser.id]
  );

  const draftKey = buildProjectDraftKey('field_po', project.id);
  const savedDraft = useMemo(
    () =>
      isEditMode
        ? null
        : readProjectFormDraft<{
            targetType?: FieldPoProposalTargetType;
            partnerName?: string;
            partnerDob?: string;
            partnerAddress?: string;
            workScope?: string;
            amount?: number;
            phone?: string;
            idCardNumber?: string;
            idCardDate?: string;
            idCardPlace?: string;
            idCardFrontUrl?: string;
            idCardFrontName?: string;
            idCardBackUrl?: string;
            idCardBackName?: string;
            bankAccountNumber?: string;
            bankAccountHolder?: string;
            bankName?: string;
            laborWorkItems?: DraftLaborRow[];
            hasInvoice?: boolean;
            isPaidFromAdvance?: boolean;
            linkedAdvanceId?: string;
          }>(draftKey),
    [draftKey, isEditMode]
  );

  const [draftRestored, setDraftRestored] = useState<boolean>(() =>
    Boolean(
      !isEditMode &&
        savedDraft &&
        (savedDraft.partnerName ||
          savedDraft.workScope ||
          savedDraft.amount ||
          (savedDraft.laborWorkItems && savedDraft.laborWorkItems.length > 0))
    )
  );
  const [targetType, setTargetType] = useState<FieldPoProposalTargetType>(
    editingProposal?.targetType ?? savedDraft?.targetType ?? 'LABOR'
  );
  const [partnerName, setPartnerName] = useState(
    editingProposal?.partnerName ?? savedDraft?.partnerName ?? ''
  );
  const [partnerDob, setPartnerDob] = useState(
    editingProposal?.partnerDob ?? savedDraft?.partnerDob ?? ''
  );
  const [partnerAddress, setPartnerAddress] = useState(
    editingProposal?.partnerAddress ?? savedDraft?.partnerAddress ?? ''
  );
  const [workScope, setWorkScope] = useState(
    editingProposal?.workScope ?? savedDraft?.workScope ?? ''
  );
  const [workScopeTouched, setWorkScopeTouched] = useState(
    Boolean(editingProposal?.workScope || savedDraft?.workScope)
  );
  const [amount, setAmount] = useState<number>(
    editingProposal?.amount ?? savedDraft?.amount ?? 0
  );
  const [phone, setPhone] = useState(
    editingProposal?.phone ?? savedDraft?.phone ?? ''
  );
  const [idCardNumber, setIdCardNumber] = useState(
    editingProposal?.idCardNumber ?? savedDraft?.idCardNumber ?? ''
  );
  const [idCardDate, setIdCardDate] = useState(
    editingProposal?.idCardDate ?? savedDraft?.idCardDate ?? ''
  );
  const [idCardPlace, setIdCardPlace] = useState(
    editingProposal?.idCardPlace ??
      savedDraft?.idCardPlace ??
      DEFAULT_CCCD_ISSUE_PLACE
  );
  const [idCardFrontUrl, setIdCardFrontUrl] = useState(
    editingProposal?.idCardFrontUrl ?? savedDraft?.idCardFrontUrl ?? ''
  );
  const [idCardFrontName, setIdCardFrontName] = useState(
    editingProposal?.idCardFrontName ?? savedDraft?.idCardFrontName ?? ''
  );
  const [idCardBackUrl, setIdCardBackUrl] = useState(
    editingProposal?.idCardBackUrl ?? savedDraft?.idCardBackUrl ?? ''
  );
  const [idCardBackName, setIdCardBackName] = useState(
    editingProposal?.idCardBackName ?? savedDraft?.idCardBackName ?? ''
  );
  const cccdFrontFileRef = useRef<File | null>(null);
  const cccdBackFileRef = useRef<File | null>(null);
  const [isScanningCccd, setIsScanningCccd] = useState(false);
  const [cccdOcrNotice, setCccdOcrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const quoteFileRef = useRef<File | null>(null);
  const [quoteFileName, setQuoteFileName] = useState(
    editingProposal?.quotationName ?? ''
  );
  const [quoteFileUrl, setQuoteFileUrl] = useState(
    editingProposal?.quotationUrl ?? ''
  );
  const [isScanningQuote, setIsScanningQuote] = useState(false);
  const [quoteOcrProgressText, setQuoteOcrProgressText] = useState('');
  const [quoteOcrNotice, setQuoteOcrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [bankAccountNumber, setBankAccountNumber] = useState(
    editingProposal?.bankAccountNumber ?? savedDraft?.bankAccountNumber ?? ''
  );
  const [bankAccountHolder, setBankAccountHolder] = useState(
    editingProposal?.bankAccountHolder ?? savedDraft?.bankAccountHolder ?? ''
  );
  const [bankHolderTouched, setBankHolderTouched] = useState(
    Boolean(editingProposal?.bankAccountHolder || savedDraft?.bankAccountHolder)
  );
  const [bankName, setBankName] = useState(
    editingProposal?.bankName ?? savedDraft?.bankName ?? ''
  );
  const [laborRows, setLaborRows] = useState<DraftLaborRow[]>(() => {
    if (
      editingProposal?.laborWorkItems &&
      editingProposal.laborWorkItems.length > 0
    ) {
      return editingProposal.laborWorkItems.map((it) => ({
        id: it.id,
        name: it.name,
        quantity: it.quantity,
        unit: it.unit,
        acceptanceCriteria: it.acceptanceCriteria,
        unitPriceNet: it.unitPriceNet || laborUnitPriceFromNet(it.netAmount, it.quantity),
        netAmount: it.netAmount,
        deadline: it.deadline,
        criteriaTouched: Boolean(it.acceptanceCriteria),
      }));
    }
    return savedDraft?.laborWorkItems && savedDraft.laborWorkItems.length > 0
      ? savedDraft.laborWorkItems.map((row) => ({
          ...row,
          unitPriceNet:
            row.unitPriceNet || laborUnitPriceFromNet(row.netAmount, row.quantity),
        }))
      : [createEmptyLaborRow(1)];
  });

  const [hasInvoice, setHasInvoice] = useState<boolean>(
    editingProposal?.hasInvoice ?? savedDraft?.hasInvoice ?? false
  );
  const [isPaidFromAdvance, setIsPaidFromAdvance] = useState<boolean>(
    editingProposal?.isPaidFromAdvance ?? savedDraft?.isPaidFromAdvance ?? false
  );
  const [linkedAdvanceId, setLinkedAdvanceId] = useState<string>(
    editingProposal?.linkedAdvanceId ??
      savedDraft?.linkedAdvanceId ??
      openAdvances[0]?.id ??
      ''
  );

  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const laborSummary = useMemo(
    () => calculateLaborNetToGross(laborRows),
    [laborRows]
  );

  const derivedLaborScope = useMemo(
    () => buildWorkScopeSummaryFromLaborItems(laborSummary.items),
    [laborSummary.items]
  );

  useEffect(() => {
    if (isEditMode) return;
    if (
      !partnerName &&
      !workScope &&
      !amount &&
      !phone &&
      !idCardNumber &&
      !idCardFrontUrl &&
      !idCardBackUrl &&
      laborSummary.totalNet === 0
    ) {
      return;
    }
    writeProjectFormDraft(draftKey, {
      targetType,
      partnerName,
      partnerDob,
      partnerAddress,
      workScope,
      amount,
      phone,
      idCardNumber,
      idCardDate,
      idCardPlace,
      idCardFrontUrl,
      idCardFrontName,
      idCardBackUrl,
      idCardBackName,
      bankAccountNumber,
      bankAccountHolder,
      bankName,
      laborWorkItems: laborRows,
      hasInvoice,
      isPaidFromAdvance,
      linkedAdvanceId,
    });
  }, [
    draftKey,
    targetType,
    partnerName,
    partnerDob,
    partnerAddress,
    workScope,
    amount,
    phone,
    idCardNumber,
    idCardDate,
    idCardPlace,
    idCardFrontUrl,
    idCardFrontName,
    idCardBackUrl,
    idCardBackName,
    bankAccountNumber,
    bankAccountHolder,
    bankName,
    laborRows,
    laborSummary.totalNet,
    hasInvoice,
    isPaidFromAdvance,
    linkedAdvanceId,
  ]);

  const handleClearDraft = () => {
    clearProjectFormDraft(draftKey);
    setTargetType('LABOR');
    setPartnerName('');
    setPartnerDob('');
    setPartnerAddress('');
    setWorkScope('');
    setWorkScopeTouched(false);
    setAmount(0);
    setPhone('');
    setIdCardNumber('');
    setIdCardDate('');
    setIdCardPlace(DEFAULT_CCCD_ISSUE_PLACE);
    setIdCardFrontUrl('');
    setIdCardFrontName('');
    setIdCardBackUrl('');
    setIdCardBackName('');
    setBankAccountNumber('');
    setBankAccountHolder('');
    setBankHolderTouched(false);
    setBankName('');
    setLaborRows([createEmptyLaborRow(1)]);
    setHasInvoice(false);
    setIsPaidFromAdvance(false);
    setLinkedAdvanceId(openAdvances[0]?.id ?? '');
    setDraftRestored(false);
  };

  const handlePartnerNameChange = (value: string) => {
    setPartnerName(value);
    if (!bankHolderTouched) {
      setBankAccountHolder(value.trim().toUpperCase());
    }
  };

  const handleLaborRowChange = (
    id: string,
    patch: Partial<DraftLaborRow>
  ) => {
    setLaborRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = syncLaborUnitPriceAndNet(row, patch);
        if (patch.name !== undefined && !next.criteriaTouched) {
          next.acceptanceCriteria = patch.name.trim()
            ? suggestAcceptanceCriteria(patch.name)
            : '';
        }
        return next;
      })
    );
  };

  const handleAddLaborRow = () => {
    setLaborRows((prev) => [...prev, createEmptyLaborRow(prev.length + 1)]);
  };

  const handleRemoveLaborRow = (id: string) => {
    setLaborRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleUploadCccd = async (
    side: 'front' | 'back',
    file?: File | null
  ) => {
    if (!file) return;
    if (side === 'front') cccdFrontFileRef.current = file;
    else cccdBackFileRef.current = file;
    setCccdOcrNotice(null);
    setErrorMsg(null);
    setUploadingSide(side);
    const res = await uploadFileToNikkohStorage(
      file,
      'field-proposals',
      project.id
    );
    setUploadingSide(null);
    if (!res.ok || !res.publicUrl) {
      setErrorMsg(res.error || 'Không thể tải ảnh CCCD lên kho lưu trữ.');
      return;
    }
    if (side === 'front') {
      setIdCardFrontUrl(res.publicUrl);
      setIdCardFrontName(res.fileName || file.name);
    } else {
      setIdCardBackUrl(res.publicUrl);
      setIdCardBackName(res.fileName || file.name);
    }
  };

  const handleSelectDirectoryPartner = (partner: DirectoryPartner) => {
    handlePartnerNameChange(partner.name);
    if (partner.dateOfBirth) {
      setPartnerDob(normalizeCccdDateToVN(partner.dateOfBirth) || partner.dateOfBirth);
    }
    if (partner.address) setPartnerAddress(partner.address);
    if (partner.phone) setPhone(partner.phone);
    if (partner.idCardNumber) setIdCardNumber(partner.idCardNumber);
    if (partner.idCardDate) {
      setIdCardDate(normalizeCccdDateToVN(partner.idCardDate) || partner.idCardDate);
    }
    if (partner.idCardPlace) setIdCardPlace(partner.idCardPlace);
    if (partner.idCardFrontUrl) {
      setIdCardFrontUrl(partner.idCardFrontUrl);
      setIdCardFrontName('CCCD mặt trước (từ Danh bạ)');
    }
    if (partner.idCardBackUrl) {
      setIdCardBackUrl(partner.idCardBackUrl);
      setIdCardBackName('CCCD mặt sau (từ Danh bạ)');
    }
    if (partner.bankAccountNumber) setBankAccountNumber(partner.bankAccountNumber);
    if (partner.bankName) setBankName(partner.bankName);
    if (partner.bankAccountHolder) {
      setBankAccountHolder(partner.bankAccountHolder);
      setBankHolderTouched(true);
    }
  };

  const handleScanQuotationWithGemini = async (overrideFile?: File) => {
    const file = overrideFile ?? quoteFileRef.current;
    if (!file) return;
    quoteFileRef.current = file;
    setQuoteFileName(file.name);
    setIsScanningQuote(true);
    setQuoteOcrProgressText('Đang chuẩn bị phân tích báo giá...');
    setQuoteOcrNotice(null);
    try {
      const [uploadRes, res] = await Promise.all([
        uploadFileToNikkohStorage(file, 'field-proposals', project.id).catch(
          () => ({ ok: false as const, publicUrl: '' })
        ),
        extractQuotationFromFile(file, file.name, (p) =>
          setQuoteOcrProgressText(p.message)
        ),
      ]);
      if (uploadRes.ok && uploadRes.publicUrl) {
        setQuoteFileUrl(uploadRes.publicUrl);
      }
      if (!res.ok || !res.data) {
        setQuoteOcrNotice({
          type: 'error',
          text:
            res.error ||
            'AI chưa đọc được dữ liệu từ file báo giá. Vui lòng kiểm tra file hoặc nhập tay bên dưới.',
        });
        return;
      }
      const d = res.data;
      if (d.partnerName) handlePartnerNameChange(d.partnerName);
      if (d.phone) setPhone(d.phone);
      if (d.address) setPartnerAddress(d.address);
      if (d.bankAccountNumber) setBankAccountNumber(d.bankAccountNumber);
      if (d.bankName) setBankName(d.bankName);
      if (d.bankAccountHolder || d.partnerName) {
        setBankAccountHolder((d.bankAccountHolder || d.partnerName).toUpperCase());
        setBankHolderTouched(true);
      }
      if (d.items.length > 0) {
        setWorkScope(d.items.map((it) => it.name).join('; '));
        setWorkScopeTouched(true);
        if (targetType === 'LABOR') {
          setLaborRows(
            d.items.map((it, idx) => ({
              id: `fpo-ocr-${Date.now()}-${idx + 1}`,
              name: it.name,
              quantity: it.quantity || 1,
              unit: it.unit || 'gói',
              acceptanceCriteria: suggestAcceptanceCriteria(it.name),
              unitPriceNet:
                it.unitPrice || laborUnitPriceFromNet(it.totalAmount, it.quantity || 1),
              netAmount: it.totalAmount,
              criteriaTouched: false,
            }))
          );
        }
      }
      if (targetType === 'SUPPLIER') {
        const nextAmount = d.totalAmount > 0 ? d.totalAmount : d.preTaxAmount;
        if (nextAmount > 0) setAmount(nextAmount);
        if (d.vatPercent > 0) setHasInvoice(true);
      }
      setQuoteOcrNotice({
        type: 'success',
        text: `✨ AI đã tự động trích xuất ${res.extractedCount ?? 0} nhóm thông tin từ "${file.name}" — Vui lòng kiểm tra lại bên dưới.`,
      });
    } finally {
      setIsScanningQuote(false);
      setQuoteOcrProgressText('');
    }
  };

  const handleScanCccdWithGemini = async () => {
    const hasImg = Boolean(
      cccdFrontFileRef.current ||
        cccdBackFileRef.current ||
        idCardFrontUrl ||
        idCardBackUrl
    );
    if (!hasImg) return;
    setIsScanningCccd(true);
    setCccdOcrNotice(null);
    try {
      const res = await extractCccdFromImages({
        frontFile: cccdFrontFileRef.current,
        backFile: cccdBackFileRef.current,
        frontUrl: idCardFrontUrl,
        backUrl: idCardBackUrl,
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
      if (d.idNumber) setIdCardNumber(d.idNumber);
      if (d.dateOfBirth) setPartnerDob(d.dateOfBirth);
      if (d.permanentAddress) setPartnerAddress(d.permanentAddress);
      if (d.issueDate) setIdCardDate(d.issueDate);
      if (d.issuePlace) setIdCardPlace(d.issuePlace);
      setCccdOcrNotice({
        type: 'success',
        text: `Đã tự động điền thông tin từ ảnh CCCD (${res.extractedCount ?? 0}/6 trường) — Vui lòng kiểm tra lại`,
      });
    } finally {
      setIsScanningCccd(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || submittingRef.current) return;
    setErrorMsg(null);

    const effectiveScope =
      targetType === 'LABOR'
        ? (workScopeTouched ? workScope.trim() : derivedLaborScope || workScope.trim())
        : workScope.trim();

    if (targetType === 'LABOR') {
      const check = validateLaborPoFields(
        {
          partnerName,
          partnerDob,
          partnerAddress,
          partnerMobile: phone,
          partnerIdCard: idCardNumber,
          partnerIdCardDate: idCardDate,
          partnerIdCardPlace: idCardPlace,
          partnerIdCardFrontUrl: idCardFrontUrl,
          partnerIdCardBackUrl: idCardBackUrl,
          bankAccountNumber,
          bankAccountHolder,
          bankName,
          laborWorkItems: laborRows,
        },
        { requireWorkItems: true }
      );
      if (!check.ok) {
        setErrorMsg(check.error || 'Vui lòng điền đầy đủ thông tin Nhân công.');
        return;
      }
      if (!effectiveScope) {
        setErrorMsg('Vui lòng nhập tên ít nhất 1 hạng mục công việc.');
        return;
      }
    } else {
      if (!partnerName.trim()) {
        setErrorMsg('Vui lòng nhập Tên Cửa hàng vật tư.');
        return;
      }
      if (!effectiveScope) {
        setErrorMsg('Vui lòng nhập hạng mục vật tư cần thanh toán.');
        return;
      }
      if (amount <= 0) {
        setErrorMsg('Số tiền đề xuất phải lớn hơn 0 VNĐ.');
        return;
      }
      if (!phone.trim()) {
        setErrorMsg('Vui lòng nhập Số điện thoại liên hệ.');
        return;
      }
      if (!idCardNumber.trim()) {
        setErrorMsg('Vui lòng nhập Số CCCD.');
        return;
      }
      if (!idCardFrontUrl || !idCardBackUrl) {
        setErrorMsg(
          'Vui lòng tải lên đầy đủ ảnh CCCD mặt trước và mặt sau trước khi gửi Purchasing.'
        );
        return;
      }
    }

    if (isPaidFromAdvance && !linkedAdvanceId) {
      setErrorMsg(
        'Vui lòng chọn Khoản Tạm ứng công trường đã giải ngân để liên kết hoàn ứng.'
      );
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    try {
      const res = await onSubmit({
        targetType,
        partnerName: partnerName.trim(),
        partnerDob: targetType === 'LABOR' ? partnerDob.trim() : undefined,
        partnerAddress: targetType === 'LABOR' ? partnerAddress.trim() : undefined,
        workScope: effectiveScope,
        amount:
          targetType === 'LABOR' ? laborSummary.totalGross : Math.round(amount),
        phone: phone.trim(),
        idCardNumber: idCardNumber.trim(),
        idCardDate: targetType === 'LABOR' ? idCardDate.trim() : undefined,
        idCardPlace: targetType === 'LABOR' ? idCardPlace.trim() : undefined,
        idCardFrontUrl,
        idCardFrontName,
        idCardBackUrl,
        idCardBackName,
        quotationUrl: quoteFileUrl || undefined,
        quotationName: quoteFileName || undefined,
        bankAccountNumber:
          targetType === 'LABOR' ? bankAccountNumber.trim() : undefined,
        bankAccountHolder:
          targetType === 'LABOR'
            ? bankAccountHolder.trim() || partnerName.trim().toUpperCase()
            : undefined,
        bankName: targetType === 'LABOR' ? bankName.trim() : undefined,
        laborWorkItems: targetType === 'LABOR' ? laborRows : undefined,
        hasInvoice: targetType === 'LABOR' ? false : hasInvoice,
        isPaidFromAdvance,
        linkedAdvanceId: isPaidFromAdvance ? linkedAdvanceId : undefined,
      });

      if (!res.ok) {
        submittingRef.current = false;
        setSaving(false);
        setErrorMsg(res.error || 'Không thể gửi đề xuất phê duyệt.');
        return;
      }
      if (!isEditMode) {
        clearProjectFormDraft(draftKey);
      }
      onClose();
    } catch {
      submittingRef.current = false;
      setSaving(false);
      setErrorMsg('Không thể gửi đề xuất phê duyệt. Vui lòng thử lại.');
    }
  };

  const isPmDirectSubmit =
    currentUser.role === 'PM' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'SUPER_ADMIN';

  return (
    <div
      data-testid="field-po-proposal-modal"
      role="dialog"
      aria-modal="true"
      aria-label={
        isEditMode
          ? 'Chỉnh sửa & Gửi lại Đề xuất Tổ thợ / Vật tư ngoài'
          : isPmDirectSubmit
          ? 'Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Chuyển thẳng Purchasing)'
          : 'Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Gửi PM duyệt)'
      }
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-4">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold">
              {isEditMode
                ? 'Chỉnh sửa & Gửi lại Đề xuất Tổ thợ / Vật tư ngoài'
                : isPmDirectSubmit
                ? 'Đề xuất thanh toán Tổ thợ / Vật tư ngoài (PM duyệt kỹ thuật & Gửi Purchasing)'
                : 'Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Gửi PM phê duyệt)'}
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              {isEditMode && editingProposal?.status === 'NEEDS_SUPPLEMENT'
                ? 'Cập nhật đầy đủ thông tin theo yêu cầu BỔ SUNG để chuyển lại Purchasing / Kế toán lập PO.'
                : isPmDirectSubmit
                ? 'Do PM / Lãnh đạo trực tiếp lập, hệ thống tự động duyệt kỹ thuật (1 lần duy nhất) kèm chữ ký PM và chuyển thẳng sang Purchasing.'
                : 'Phiếu sẽ gửi PM phụ trách dự án phê duyệt trước khi chuyển sang Purchasing / Kế toán lập PO & Hợp đồng.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto"
        >
          {editingProposal?.status === 'PM_REVISION_REQUESTED' && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-rose-950 space-y-1">
              <div className="font-bold text-rose-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  PM {editingProposal.pmReviewedByName || ''} yêu cầu chỉnh sửa lại đề xuất:
                </span>
              </div>
              <p className="pl-5 text-rose-900 font-semibold">
                {editingProposal.pmRevisionReason || editingProposal.pmReviewNote}
              </p>
            </div>
          )}

          {editingProposal?.status === 'NEEDS_SUPPLEMENT' && (
            <div className="rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-orange-950 space-y-1">
              <div className="font-bold text-orange-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {editingProposal.supplementRequestedBy || 'Purchasing'} yêu cầu BỔ SUNG:
                </span>
              </div>
              {(editingProposal.missingFields ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-5">
                  {(editingProposal.missingFields ?? []).map((f) => (
                    <span
                      key={f}
                      className="rounded border border-orange-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-orange-900"
                    >
                      • {f}
                    </span>
                  ))}
                </div>
              )}
              {editingProposal.supplementNote && (
                <p className="pl-5 text-orange-900 font-semibold">
                  Ghi chú: {editingProposal.supplementNote}
                </p>
              )}
            </div>
          )}

          {draftRestored && !isEditMode && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900 flex items-center justify-between gap-2">
              <span className="font-medium">
                Đã tự động khôi phục bản nháp chưa lưu của dự án này.
              </span>
              <button
                type="button"
                onClick={handleClearDraft}
                className="inline-flex items-center gap-1 font-semibold text-sky-800 hover:underline whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Xóa nháp</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. Loại đối tượng */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1.5">
              1. Loại đối tượng * (Không áp dụng cho Nhà thầu phụ)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setTargetType('LABOR')}
                className={`p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                  targetType === 'LABOR'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="font-bold">Nhân công / Tổ thợ</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    targetType === 'LABOR' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  Bắt buộc nhập đủ CCCD 2 mặt &amp; lập HĐGKTG (tự động quy đổi Net → Gross 10% TNCN)
                </div>
              </button>
              <button
                type="button"
                onClick={() => setTargetType('SUPPLIER')}
                className={`p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                  targetType === 'SUPPLIER'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="font-bold">Cửa hàng bán vật tư</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    targetType === 'SUPPLIER'
                      ? 'text-slate-300'
                      : 'text-slate-500'
                  }`}
                >
                  Vật tư lẻ, điện nước, phụ kiện mua tại hiện trường
                </div>
              </button>
            </div>
          </div>

          {/* AI Đọc Báo giá nhanh (PDF Scan / Ảnh / Excel) */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  ✨ AI Đọc Báo giá (PDF Scan / Ảnh chụp / Excel)
                </div>
                <div className="text-[11px] text-slate-600">
                  Tải báo giá lên để AI tự động điền tên đối tác, hạng mục, giá trị và số tài khoản.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-white hover:bg-amber-50 text-xs font-semibold text-amber-900 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{quoteFileName ? 'Đổi file báo giá' : 'Chọn file báo giá'}</span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.xls,.xlsx,.csv,.docx,.doc,.rtf"
                    className="hidden"
                    disabled={isScanningQuote}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleScanQuotationWithGemini(f);
                      e.target.value = '';
                    }}
                  />
                </label>
                {quoteFileName && (
                  <button
                    type="button"
                    data-testid="field-po-quotation-ocr-btn"
                    disabled={isScanningQuote}
                    onClick={() => void handleScanQuotationWithGemini()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {isScanningQuote ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{quoteOcrProgressText || 'AI đang đọc...'}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>✨ AI Đọc Báo giá (Tự động điền)</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
            {quoteFileName && (
              <div className="text-[11px] font-semibold text-slate-700 truncate">
                File đã chọn: {quoteFileName}
              </div>
            )}
            {quoteOcrNotice && (
              <div
                className={`rounded-lg px-3 py-2 text-xs font-medium flex items-start gap-2 border ${
                  quoteOcrNotice.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {quoteOcrNotice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                )}
                <span>{quoteOcrNotice.text}</span>
              </div>
            )}
          </div>

          {targetType === 'LABOR' ? (
            <>
              {/* 2. Thông tin Cá nhân & CCCD 2 mặt */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 uppercase tracking-wide">
                    2. Thông tin Cá nhân &amp; CCCD 2 mặt (Bắt buộc 100%)
                  </span>
                  <span className="text-[11px] font-semibold text-amber-800">
                    Số CCCD tự động điền làm Mã số thuế cá nhân trên HĐGKTG
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Họ và tên người nhận khoán *
                    </label>
                    <PartnerAutocompleteInput
                      value={partnerName}
                      partners={partnerDirectory}
                      filterGroup="LABOR"
                      onChange={handlePartnerNameChange}
                      onSelectPartner={handleSelectDirectoryPartner}
                      placeholder="Gõ tên để chọn từ Danh bạ hoặc nhập mới (VD: Nguyễn Văn Hùng)"
                      className="w-full px-3 pr-8 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Ngày sinh (dd/mm/yyyy) *
                    </label>
                    <input
                      type="text"
                      value={partnerDob}
                      onChange={(e) => setPartnerDob(e.target.value)}
                      placeholder="15/08/1988"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Số điện thoại (Mobile) *
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0912 345 678"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Địa chỉ thường trú (theo CCCD) *
                    </label>
                    <input
                      type="text"
                      value={partnerAddress}
                      onChange={(e) => setPartnerAddress(e.target.value)}
                      placeholder="Số nhà, Xã/Phường, Quận/Huyện, Tỉnh/TP..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Số CCCD (12 số) *
                    </label>
                    <input
                      type="text"
                      maxLength={12}
                      value={idCardNumber}
                      onChange={(e) =>
                        setIdCardNumber(e.target.value.replace(/\D/g, '').slice(0, 12))
                      }
                      placeholder="001088001234"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Ngày cấp CCCD *
                    </label>
                    <input
                      type="text"
                      value={idCardDate}
                      onChange={(e) => setIdCardDate(e.target.value)}
                      placeholder="20/11/2021"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Nơi cấp CCCD *
                    </label>
                    <input
                      type="text"
                      value={idCardPlace}
                      onChange={(e) => setIdCardPlace(e.target.value)}
                      placeholder={DEFAULT_CCCD_ISSUE_PLACE}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>

                {/* CCCD 2 mặt + Gemini Vision OCR */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Tải lên 1 hoặc 2 mặt CCCD để tự động quét 6 trường thông tin:
                  </span>
                  <button
                    type="button"
                    data-testid="field-proposal-cccd-ocr-btn"
                    disabled={
                      isScanningCccd ||
                      (!cccdFrontFileRef.current &&
                        !cccdBackFileRef.current &&
                        !idCardFrontUrl &&
                        !idCardBackUrl)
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
                        <span>Đọc dữ liệu từ ảnh CCCD</span>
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
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        Ảnh CCCD Mặt trước *
                      </span>
                      {idCardFrontUrl && (
                        <a
                          href={idCardFrontUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Xem ảnh
                        </a>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadingSide === 'front'
                          ? 'Đang nén & tải...'
                          : idCardFrontName || 'Tải lên mặt trước'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) =>
                          void handleUploadCccd('front', e.target.files?.[0])
                        }
                        className="hidden"
                      />
                    </label>
                    {idCardFrontUrl && (
                      <img
                        src={idCardFrontUrl}
                        alt="CCCD mặt trước"
                        className="h-24 w-full object-contain rounded border border-slate-200 bg-slate-50"
                      />
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        Ảnh CCCD Mặt sau *
                      </span>
                      {idCardBackUrl && (
                        <a
                          href={idCardBackUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Xem ảnh
                        </a>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadingSide === 'back'
                          ? 'Đang nén & tải...'
                          : idCardBackName || 'Tải lên mặt sau'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) =>
                          void handleUploadCccd('back', e.target.files?.[0])
                        }
                        className="hidden"
                      />
                    </label>
                    {idCardBackUrl && (
                      <img
                        src={idCardBackUrl}
                        alt="CCCD mặt sau"
                        className="h-24 w-full object-contain rounded border border-slate-200 bg-slate-50"
                      />
                    )}
                  </div>
                </div>

                {/* Tài khoản ngân hàng */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Số tài khoản ngân hàng *
                    </label>
                    <input
                      type="text"
                      value={bankAccountNumber}
                      onChange={(e) => setBankAccountNumber(e.target.value)}
                      placeholder="1903..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tên chủ tài khoản *
                    </label>
                    <input
                      type="text"
                      value={bankAccountHolder}
                      onChange={(e) => {
                        setBankHolderTouched(true);
                        setBankAccountHolder(e.target.value);
                      }}
                      placeholder="NGUYEN VAN HUNG"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white uppercase font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Tên Ngân hàng *
                    </label>
                    <input
                      type="text"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      placeholder="TECHCOMBANK / VIETCOMBANK..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Bảng Đa Hạng Mục Công Việc & Tự động quy đổi Net -> Gross */}
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900 uppercase tracking-wide">
                      3. Bảng Hạng mục Công việc &amp; Quy đổi Net → Gross (Thuế TNCN 10%)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Nhập số tiền thực trả cho thợ (Net) trên từng đầu việc — hệ thống tự cộng tổng Net và quy đổi giá trị Hợp đồng Gross.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="fpo-add-labor-item-btn"
                    onClick={handleAddLaborRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Thêm hạng mục công việc</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {laborRows.map((row, idx) => {
                    const computedRow = laborSummary.items[idx];
                    return (
                      <div
                        key={row.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                              #{idx + 1} Tên hạng mục công việc *
                            </label>
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, {
                                  name: e.target.value,
                                })
                              }
                              placeholder="VD: Phá dỡ, chuyển trạc / Xây tường / Trát..."
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={laborRows.length <= 1}
                            onClick={() => handleRemoveLaborRow(row.id)}
                            className="mt-4 p-1.5 rounded border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                            title="Xóa hạng mục"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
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
                            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                              ĐVT *
                            </label>
                            <input
                              type="text"
                              value={row.unit}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, {
                                  unit: e.target.value,
                                })
                              }
                              placeholder="m2"
                              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                              Đơn giá Net (VNĐ) *
                            </label>
                            <CurrencyInput
                              value={row.unitPriceNet ?? laborUnitPriceFromNet(row.netAmount, row.quantity)}
                              onChangeValue={(val) =>
                                handleLaborRowChange(row.id, { unitPriceNet: val })
                              }
                              placeholder="VD: 140.000"
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                              Thành tiền Net (VNĐ) *
                            </label>
                            <CurrencyInput
                              value={row.netAmount}
                              onChangeValue={(val) =>
                                handleLaborRowChange(row.id, { netAmount: val })
                              }
                              placeholder="VD: 1.000.000"
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono-tabular font-bold"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-8">
                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                              Tiêu chí nghiệm thu (tự gợi ý theo đầu việc — cho phép sửa)
                            </label>
                            <input
                              type="text"
                              value={row.acceptanceCriteria ?? ''}
                              onChange={(e) =>
                                handleLaborRowChange(row.id, {
                                  acceptanceCriteria: e.target.value,
                                  criteriaTouched: true,
                                })
                              }
                              placeholder="Tiêu chí nghiệm thu..."
                              className="w-full px-2.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                            />
                          </div>
                          <div className="sm:col-span-4 text-right text-[11px] font-mono-tabular text-slate-600 pt-3">
                            Quy đổi Gross:{' '}
                            <strong className="text-slate-900">
                              {formatVND(computedRow?.grossAmount ?? 0)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tên phạm vi công việc tổng hợp trên PO
                  </label>
                  <input
                    type="text"
                    value={workScopeTouched ? workScope : derivedLaborScope}
                    onChange={(e) => {
                      setWorkScopeTouched(true);
                      setWorkScope(e.target.value);
                    }}
                    placeholder="Tự động tổng hợp từ các hạng mục công việc bên trên"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  />
                </div>

                {/* Net -> Gross Summary Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <span className="block text-[11px] text-slate-500">
                      Tổng tiền thực trả cho thợ (Net)
                    </span>
                    <span className="font-mono-tabular font-extrabold text-sm text-emerald-700">
                      {formatVND(laborSummary.totalNet)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Thuế TNCN (Miễn < 5 triệu — 0%)'
                        : 'Thuế TNCN 10% khấu trừ tại nguồn'}
                    </span>
                    <span
                      className={`font-mono-tabular font-bold text-sm ${
                        laborSummary.tncnTax === 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {formatVND(laborSummary.tncnTax)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Tổng giá trị HĐGKTG (Gross = Net)'
                        : 'Tổng giá trị HĐGKTG (Gross)'}
                    </span>
                    <span className="font-mono-tabular font-extrabold text-sm text-slate-900">
                      {formatVND(laborSummary.totalGross)}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950">
                  Quy tắc thuế TNCN Nhân công: Tổng tiền thực trả Net <strong>&lt; 5.000.000 VNĐ</strong> được <strong>miễn thuế TNCN 0%</strong> (Gross = Net); từ <strong>5.000.000 VNĐ trở lên</strong> tự động khấu trừ <strong>10% TNCN</strong> (Gross = Net / 0,9).
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Standard SUPPLIER Proposal Fields (preserved intact) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    2. Tên Cửa hàng vật tư *
                  </label>
                  <PartnerAutocompleteInput
                    required
                    value={partnerName}
                    partners={partnerDirectory}
                    filterGroup="SUPPLIER"
                    onChange={handlePartnerNameChange}
                    onSelectPartner={handleSelectDirectoryPartner}
                    placeholder="Gõ tên để chọn từ Danh bạ hoặc nhập mới (VD: Cửa hàng VLXD Minh Phát)"
                    className="w-full px-3 pr-8 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    3. Số tiền trước thuế / Giá trị mua (VNĐ) *
                  </label>
                  <CurrencyInput
                    required
                    value={amount}
                    onChangeValue={setAmount}
                    placeholder="VD: 4.500.000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phạm vi công việc / Mặt hàng mua ngoài *
                  </label>
                  <input
                    type="text"
                    required
                    value={workScope}
                    onChange={(e) => setWorkScope(e.target.value)}
                    placeholder="VD: Mua ống PVC, keo dán phát sinh"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    4. Số điện thoại *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="VD: 0912 345 678"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    5. Số CCCD / CMND *
                  </label>
                  <input
                    type="text"
                    required
                    value={idCardNumber}
                    onChange={(e) => setIdCardNumber(e.target.value)}
                    placeholder="VD: 001092001234"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>
              </div>

              {/* CCCD Upload 2 sides */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">
                      Ảnh CCCD Mặt trước *
                    </span>
                    {idCardFrontUrl && (
                      <a
                        href={idCardFrontUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Xem ảnh
                      </a>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingSide === 'front'
                        ? 'Đang tải...'
                        : idCardFrontName || 'Tải lên mặt trước'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        void handleUploadCccd('front', e.target.files?.[0])
                      }
                      className="hidden"
                    />
                  </label>
                  {idCardFrontUrl && (
                    <img
                      src={idCardFrontUrl}
                      alt="CCCD mặt trước"
                      className="h-24 w-full object-cover rounded border border-slate-200 bg-white"
                    />
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">
                      Ảnh CCCD Mặt sau *
                    </span>
                    {idCardBackUrl && (
                      <a
                        href={idCardBackUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Xem ảnh
                      </a>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingSide === 'back'
                        ? 'Đang tải...'
                        : idCardBackName || 'Tải lên mặt sau'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        void handleUploadCccd('back', e.target.files?.[0])
                      }
                      className="hidden"
                    />
                  </label>
                  {idCardBackUrl && (
                    <img
                      src={idCardBackUrl}
                      alt="CCCD mặt sau"
                      className="h-24 w-full object-cover rounded border border-slate-200 bg-white"
                    />
                  )}
                </div>
              </div>

              {/* 6. Hóa đơn */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  6. Hóa đơn tài chính *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer ${
                      hasInvoice
                        ? 'border-slate-900 bg-slate-50 font-semibold text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="proposalHasInvoice"
                      checked={hasInvoice}
                      onChange={() => setHasInvoice(true)}
                    />
                    <span>Có hóa đơn (VAT 8%)</span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer ${
                      !hasInvoice
                        ? 'border-slate-900 bg-slate-50 font-semibold text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="proposalHasInvoice"
                      checked={!hasInvoice}
                      onChange={() => setHasInvoice(false)}
                    />
                    <span>Không có hóa đơn (VAT 0%)</span>
                  </label>
                </div>
              </div>
            </>
          )}

          {/* Nguồn tiền thanh toán (BẮT BUỘC) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <label className="block font-bold text-slate-900">
              {targetType === 'LABOR' ? '4' : '7'}. Nguồn tiền thanh toán *
            </label>

            <label
              className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                isPaidFromAdvance
                  ? 'border-blue-600 bg-blue-50 text-blue-950'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <input
                type="radio"
                name="proposalPaymentSource"
                checked={isPaidFromAdvance}
                onChange={() => {
                  setIsPaidFromAdvance(true);
                  if (!linkedAdvanceId && openAdvances[0]) {
                    setLinkedAdvanceId(openAdvances[0].id);
                  }
                }}
                className="mt-0.5"
              />
              <div className="w-full">
                <div className="font-bold">
                  1. Chi từ Khoản Tạm ứng Công trường (Gửi PM phụ trách duyệt trừ tạm ứng)
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Phiếu sẽ chuyển tới <strong>PM phụ trách chính</strong> duyệt: nếu duyệt sẽ tự động trừ số dư tạm ứng &amp; báo Purchasing chỉ lập PO lưu hồ sơ (không lập ĐNTT mới); nếu PM không dùng quỹ tạm ứng sẽ chuyển thẳng sang Purchasing lập PO &amp; ĐNTT nguồn mới.
                </div>
              </div>
            </label>

            {isPaidFromAdvance && (
              <div className="pt-1">
                {openAdvances.length === 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 font-semibold">
                    Dự án chưa có Khoản Tạm ứng công trường nào đang mở. Vui lòng đề xuất tạm ứng tại Tab Chi phí hoặc chọn Nguồn tiền mới bên dưới.
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-blue-950 mb-1">
                      Trừ vào khoản tạm ứng nào: *
                    </label>
                    <select
                      value={linkedAdvanceId}
                      onChange={(e) => setLinkedAdvanceId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-blue-300 bg-white text-slate-900 font-semibold"
                    >
                      {openAdvances.map((adv) => {
                        const summary = computeAdvanceReconciliation(
                          adv,
                          project
                        );
                        const holder = adv.holderName || adv.createdByName;
                        return (
                          <option key={adv.id} value={adv.id}>
                            {adv.description} - {holder} -{' '}
                            {formatVND(adv.disbursedAmount ?? adv.requestedAmount)}{' '}
                            (Còn lại: {formatVND(summary.surplusAmount)} · Ngày{' '}
                            {formatDateVN(adv.disbursedDate || adv.neededDate)})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}
              </div>
            )}

            <label
              className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                !isPaidFromAdvance
                  ? 'border-amber-500 bg-amber-50/70 text-slate-900'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <input
                type="radio"
                name="proposalPaymentSource"
                checked={!isPaidFromAdvance}
                onChange={() => setIsPaidFromAdvance(false)}
                className="mt-0.5"
              />
              <div>
                <div className="font-bold">
                  2. Nguồn tiền mới (PM duyệt → Purchasing lập PO &amp; ĐNTT)
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Phiếu sẽ qua PM phụ trách dự án phê duyệt, sau đó chuyển sang Purchasing / Kế toán lập PO, Hợp đồng (nếu có) và ĐNTT để chi tiền mới.
                </div>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="submit"
              disabled={
                saving ||
                uploadingSide !== null ||
                (isPaidFromAdvance && openAdvances.length === 0)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-sm disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {saving
                  ? 'Đang gửi...'
                  : isEditMode
                  ? editingProposal?.status === 'NEEDS_SUPPLEMENT'
                    ? 'Cập nhật & Gửi lại Purchasing'
                    : isPmDirectSubmit
                    ? 'Cập nhật, Duyệt & Gửi Purchasing'
                    : 'Cập nhật & Gửi lại PM duyệt'
                  : isPmDirectSubmit
                  ? isPaidFromAdvance
                    ? '✓ Duyệt & Gửi Purchasing (Trừ Tạm ứng)'
                    : '✓ Duyệt kỹ thuật & Gửi Purchasing'
                  : isPaidFromAdvance
                  ? 'Gửi PM duyệt trừ tạm ứng'
                  : 'Gửi PM phê duyệt'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
