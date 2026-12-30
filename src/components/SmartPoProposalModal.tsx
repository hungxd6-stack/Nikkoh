import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  HardHat,
  Loader2,
  Package,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DirectoryPartner,
  PoPartnerType,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import {
  calculateLaborNetToGross,
  LaborWorkItemInput,
  laborUnitPriceFromNet,
  syncLaborUnitPriceAndNet,
  UpsertPurchaseOrderPayload,
} from '../utils/purchaseOrders';
import {
  ProposalRequiredFieldKey,
  QuotationExtractedItem,
  validateProposalRequiredFields,
} from '../utils/quotationOcr';
import { buildDraftPoPayloadFromSmartProposal } from '../utils/poProposalWorkflow';
import { resolveAddendumRouting } from '../utils/poAddendumWorkflow';
import { extractQuotationFromFile } from '../services/quotationOcrService';
import { extractCccdFromImages } from '../services/cccdOcrService';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { PartnerAutocompleteInput } from './PartnerAutocompleteInput';
import {
  computeAdvanceReconciliation,
  getDisbursedOpenAdvancesForProject,
} from '../utils/siteSupervisorWorkflow';

interface SmartPoProposalModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project;
  currentUser: UserAccount;
  directoryPartners: DirectoryPartner[];
  /** PO đang chạy nếu PM/Giám sát bấm "+ Đề xuất Phát sinh" trực tiếp từ hồ sơ nhà thầu */
  prefillBasePo?: PurchaseOrder | null;
  onSubmitDraftPo: (payload: UpsertPurchaseOrderPayload) => Promise<boolean> | boolean;
}

interface SavedDraftState {
  partnerType: PoPartnerType;
  partnerName: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  taxCode: string;
  partnerDob: string;
  idCardNumber: string;
  idCardDate: string;
  idCardPlace: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
  bankAccountNumber: string;
  bankName: string;
  bankAccountHolder: string;
  workScope: string;
  preTaxAmount: number;
  vatPercent: number;
  laborItems: LaborWorkItemInput[];
  quotationItems: QuotationExtractedItem[];
  quotationFileUrl: string;
  quotationFileName: string;
  isPaidFromAdvance: boolean;
  linkedAdvanceId: string;
  notes: string;
  savedAt: string;
}

const fmtVnd = (n: number) =>
  `${new Intl.NumberFormat('vi-VN').format(Math.round(n || 0))} ₫`;

function toVnDate(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return trimmed;
}

function makeEmptyLaborItem(): LaborWorkItemInput {
  return {
    id: `li-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: '',
    unit: 'gói',
    quantity: 1,
    unitPriceNet: 0,
    netAmount: 0,
  };
}

export const SmartPoProposalModal: React.FC<SmartPoProposalModalProps> = ({
  isOpen,
  onClose,
  project,
  currentUser,
  directoryPartners,
  prefillBasePo = null,
  onSubmitDraftPo,
}) => {
  const draftKey = `nikkoh_smart_po_draft_${project.id}_${currentUser.id}`;

  const [partnerType, setPartnerType] = useState<PoPartnerType>('SUBCONTRACTOR');
  const [partnerName, setPartnerName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [taxCode, setTaxCode] = useState('');

  // Labor-specific fields
  const [partnerDob, setPartnerDob] = useState('');
  const [idCardNumber, setIdCardNumber] = useState('');
  const [idCardDate, setIdCardDate] = useState('');
  const [idCardPlace, setIdCardPlace] = useState('Cục Cảnh sát QLHC về TTXH');
  const [idCardFrontUrl, setIdCardFrontUrl] = useState('');
  const [idCardBackUrl, setIdCardBackUrl] = useState('');
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);

  // Bank
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');

  // Scope & Financials
  const [workScope, setWorkScope] = useState('');
  const [preTaxAmount, setPreTaxAmount] = useState<number>(0);
  const [vatPercent, setVatPercent] = useState<number>(8);
  const [laborItems, setLaborItems] = useState<LaborWorkItemInput[]>([makeEmptyLaborItem()]);
  const [quotationItems, setQuotationItems] = useState<QuotationExtractedItem[]>([]);

  // Quotation file upload & AI OCR
  const [quotationFileUrl, setQuotationFileUrl] = useState('');
  const [quotationFileName, setQuotationFileName] = useState('');
  const quoteFileRef = useRef<File | null>(null);
  const [isUploadingQuote, setIsUploadingQuote] = useState(false);
  const [isRunningQuoteOcr, setIsRunningQuoteOcr] = useState(false);
  const [quoteOcrProgressText, setQuoteOcrProgressText] = useState('');
  const [quoteOcrNotice, setQuoteOcrNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // CCCD OCR & upload
  const [isUploadingFront, setIsUploadingFront] = useState(false);
  const [isUploadingBack, setIsUploadingBack] = useState(false);
  const [isRunningCccdOcr, setIsRunningCccdOcr] = useState(false);
  const [cccdOcrNotice, setCccdOcrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Advance payment toggle
  const [isPaidFromAdvance, setIsPaidFromAdvance] = useState(false);
  const [linkedAdvanceId, setLinkedAdvanceId] = useState('');
  const [notes, setNotes] = useState('');

  // Validation & Submit
  const [showValidation, setShowValidation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Khi PM / Giám sát bấm "+ Đề xuất Phát sinh" trực tiếp từ 1 hồ sơ nhà thầu đang chạy
  useEffect(() => {
    if (!isOpen || !prefillBasePo) return;
    setPartnerType(prefillBasePo.partnerType);
    setPartnerName(prefillBasePo.partnerName || '');
    setContactName(prefillBasePo.partnerAttention || '');
    setPhone(prefillBasePo.partnerMobile || '');
    setEmail(prefillBasePo.partnerEmail || '');
    setAddress(prefillBasePo.partnerAddress || '');
    setTaxCode(prefillBasePo.partnerTaxCode || '');
    setPartnerDob(prefillBasePo.partnerDob || '');
    setIdCardNumber(prefillBasePo.partnerIdCard || '');
    setIdCardDate(prefillBasePo.partnerIdCardDate || '');
    setIdCardPlace(prefillBasePo.partnerIdCardPlace || 'Cục Cảnh sát QLHC về TTXH');
    setIdCardFrontUrl(prefillBasePo.partnerIdCardFrontUrl || '');
    setIdCardBackUrl(prefillBasePo.partnerIdCardBackUrl || '');
    setBankAccountNumber(prefillBasePo.bankAccountNumber || '');
    setBankName(prefillBasePo.bankName || '');
    setBankAccountHolder(
      prefillBasePo.bankAccountHolder || prefillBasePo.partnerName || ''
    );
    setVatPercent(
      prefillBasePo.partnerType === 'LABOR' ? 0 : prefillBasePo.vatPercent ?? 8
    );
    setWorkScope('');
    setPreTaxAmount(0);
  }, [isOpen, prefillBasePo]);

  // Tự động nhận diện Tình huống A (gói cũ đã thanh toán 100% -> PO-02 độc lập) vs Tình huống B (gói cũ chưa thanh toán hết -> PO Phát sinh & Phụ lục HĐ)
  const addendumRouting = useMemo(
    () =>
      resolveAddendumRouting(project, {
        partnerName,
        linkedContractorId: prefillBasePo?.linkedContractorId,
        explicitBasePo: prefillBasePo,
      }),
    [project, partnerName, prefillBasePo]
  );
  const [draftRestoredNotice, setDraftRestoredNotice] = useState(false);
  const hydratedRef = useRef(false);

  const openAdvances = useMemo(
    () => getDisbursedOpenAdvancesForProject(project, currentUser.id),
    [project, currentUser.id]
  );

  // Escape to close
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Restore localStorage draft on open
  useEffect(() => {
    if (!isOpen) {
      hydratedRef.current = false;
      return;
    }
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedDraftState>;
        if (parsed && (parsed.partnerName || parsed.workScope || parsed.quotationFileName)) {
          if (parsed.partnerType) setPartnerType(parsed.partnerType);
          setPartnerName(parsed.partnerName ?? '');
          setContactName(parsed.contactName ?? '');
          setPhone(parsed.phone ?? '');
          setEmail(parsed.email ?? '');
          setAddress(parsed.address ?? '');
          setTaxCode(parsed.taxCode ?? '');
          setPartnerDob(parsed.partnerDob ?? '');
          setIdCardNumber(parsed.idCardNumber ?? '');
          setIdCardDate(parsed.idCardDate ?? '');
          setIdCardPlace(parsed.idCardPlace ?? 'Cục Cảnh sát QLHC về TTXH');
          setIdCardFrontUrl(parsed.idCardFrontUrl ?? '');
          setIdCardBackUrl(parsed.idCardBackUrl ?? '');
          setBankAccountNumber(parsed.bankAccountNumber ?? '');
          setBankName(parsed.bankName ?? '');
          setBankAccountHolder(parsed.bankAccountHolder ?? '');
          setWorkScope(parsed.workScope ?? '');
          setPreTaxAmount(Number(parsed.preTaxAmount) || 0);
          setVatPercent(
            parsed.vatPercent !== undefined ? Number(parsed.vatPercent) : 8
          );
          if (Array.isArray(parsed.laborItems) && parsed.laborItems.length > 0) {
            setLaborItems(parsed.laborItems);
          }
          if (Array.isArray(parsed.quotationItems)) {
            setQuotationItems(parsed.quotationItems);
          }
          setQuotationFileUrl(parsed.quotationFileUrl ?? '');
          setQuotationFileName(parsed.quotationFileName ?? '');
          setIsPaidFromAdvance(Boolean(parsed.isPaidFromAdvance));
          setLinkedAdvanceId(parsed.linkedAdvanceId ?? '');
          setNotes(parsed.notes ?? '');
          setDraftRestoredNotice(true);
        }
      }
    } catch {
      // Ignore corrupt draft
    }
    hydratedRef.current = true;
  }, [isOpen, draftKey]);

  // Auto-save draft to localStorage
  useEffect(() => {
    if (!isOpen || !hydratedRef.current) return;
    const hasContent =
      partnerName.trim() ||
      workScope.trim() ||
      quotationFileName.trim() ||
      preTaxAmount > 0 ||
      laborItems.some((i) => (i.name ?? '').trim() || i.netAmount > 0);
    if (!hasContent) return;
    const timer = setTimeout(() => {
      try {
        const snapshot: SavedDraftState = {
          partnerType,
          partnerName,
          contactName,
          phone,
          email,
          address,
          taxCode,
          partnerDob,
          idCardNumber,
          idCardDate,
          idCardPlace,
          idCardFrontUrl: idCardFrontUrl.startsWith('blob:') ? '' : idCardFrontUrl,
          idCardBackUrl: idCardBackUrl.startsWith('blob:') ? '' : idCardBackUrl,
          bankAccountNumber,
          bankName,
          bankAccountHolder,
          workScope,
          preTaxAmount,
          vatPercent,
          laborItems,
          quotationItems,
          quotationFileUrl: quotationFileUrl.startsWith('blob:') ? '' : quotationFileUrl,
          quotationFileName,
          isPaidFromAdvance,
          linkedAdvanceId,
          notes,
          savedAt: new Date().toISOString(),
        };
        window.localStorage.setItem(draftKey, JSON.stringify(snapshot));
      } catch {
        // Quota exceeded; ignore safely
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [
    isOpen,
    draftKey,
    partnerType,
    partnerName,
    contactName,
    phone,
    email,
    address,
    taxCode,
    partnerDob,
    idCardNumber,
    idCardDate,
    idCardPlace,
    idCardFrontUrl,
    idCardBackUrl,
    bankAccountNumber,
    bankName,
    bankAccountHolder,
    workScope,
    preTaxAmount,
    vatPercent,
    laborItems,
    quotationItems,
    quotationFileUrl,
    quotationFileName,
    isPaidFromAdvance,
    linkedAdvanceId,
    notes,
  ]);

  const resetForm = () => {
    setPartnerName('');
    setContactName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setTaxCode('');
    setPartnerDob('');
    setIdCardNumber('');
    setIdCardDate('');
    setIdCardPlace('Cục Cảnh sát QLHC về TTXH');
    setIdCardFrontUrl('');
    setIdCardBackUrl('');
    setFrontFile(null);
    setBackFile(null);
    setBankAccountNumber('');
    setBankName('');
    setBankAccountHolder('');
    setWorkScope('');
    setPreTaxAmount(0);
    setVatPercent(8);
    setLaborItems([makeEmptyLaborItem()]);
    setQuotationItems([]);
    setQuotationFileUrl('');
    setQuotationFileName('');
    quoteFileRef.current = null;
    setQuoteOcrNotice(null);
    setCccdOcrNotice(null);
    setIsPaidFromAdvance(false);
    setLinkedAdvanceId('');
    setNotes('');
    setShowValidation(false);
    setDraftRestoredNotice(false);
    try {
      window.localStorage.removeItem(draftKey);
    } catch {
      // ignore
    }
  };

  const isLabor = partnerType === 'LABOR';

  const laborSummary = useMemo(
    () => calculateLaborNetToGross(laborItems),
    [laborItems]
  );

  const effectiveAmountForValidation = isLabor
    ? laborSummary.totalNet
    : preTaxAmount;

  const effectiveWorkScope = useMemo(() => {
    if (workScope.trim()) return workScope.trim();
    if (isLabor) {
      return laborItems
        .map((i) => i.name.trim())
        .filter(Boolean)
        .join('; ');
    }
    return quotationItems
      .map((i) => i.name.trim())
      .filter(Boolean)
      .join('; ');
  }, [workScope, isLabor, laborItems, quotationItems]);

  const validation = useMemo(
    () =>
      validateProposalRequiredFields({
        partnerType,
        partnerName,
        phone,
        contactName,
        workScope: effectiveWorkScope,
        amount: effectiveAmountForValidation,
        idCardNumber,
        idCardFrontUrl,
        idCardBackUrl,
      }),
    [
      partnerType,
      partnerName,
      phone,
      contactName,
      effectiveWorkScope,
      effectiveAmountForValidation,
      idCardNumber,
      idCardFrontUrl,
      idCardBackUrl,
    ]
  );

  const isMissing = (key: ProposalRequiredFieldKey) =>
    showValidation && validation.missingKeys.has(key);

  const fieldCls = (key?: ProposalRequiredFieldKey) =>
    `w-full rounded-lg border px-3 py-2 text-sm transition-colors focus:outline-none focus:ring-2 ${
      key && isMissing(key)
        ? 'border-rose-500 bg-rose-50/70 text-slate-900 focus:ring-rose-200'
        : 'border-slate-300 bg-white text-slate-900 focus:border-slate-900 focus:ring-slate-200'
    }`;

  const handleSelectDirectoryPartner = (partner: DirectoryPartner) => {
    setPartnerName(partner.name || '');
    if (partner.contactName) setContactName(partner.contactName);
    if (partner.phone) setPhone(partner.phone);
    if (partner.email) setEmail(partner.email);
    if (partner.address) setAddress(partner.address);
    if (partner.taxCode) setTaxCode(partner.taxCode);
    if (partner.dateOfBirth) setPartnerDob(toVnDate(partner.dateOfBirth));
    if (partner.idCardNumber) setIdCardNumber(partner.idCardNumber);
    if (partner.idCardDate) setIdCardDate(toVnDate(partner.idCardDate));
    if (partner.idCardPlace) setIdCardPlace(partner.idCardPlace);
    if (partner.idCardFrontUrl) setIdCardFrontUrl(partner.idCardFrontUrl);
    if (partner.idCardBackUrl) setIdCardBackUrl(partner.idCardBackUrl);
    if (partner.bankAccountNumber) setBankAccountNumber(partner.bankAccountNumber);
    if (partner.bankName) setBankName(partner.bankName);
    setBankAccountHolder(partner.bankAccountHolder || partner.name || '');
  };

  const runQuotationOcr = async (
    source: File | string,
    displayName?: string
  ) => {
    setIsRunningQuoteOcr(true);
    setQuoteOcrProgressText('Đang chuẩn bị phân tích báo giá...');
    setQuoteOcrNotice(null);
    try {
      const ocr = await extractQuotationFromFile(source, displayName, (p) =>
        setQuoteOcrProgressText(p.message)
      );
      setIsRunningQuoteOcr(false);
      setQuoteOcrProgressText('');

      if (!ocr.ok || !ocr.data) {
        setQuoteOcrNotice({
          type: 'warning',
          text:
            ocr.error ||
            'Đã lưu file báo giá nhưng AI chưa đọc được nội dung. Vui lòng kiểm tra và điền các trường bắt buộc bên dưới.',
        });
        setShowValidation(true);
        return;
      }

      const d = ocr.data;
      if (d.partnerName) setPartnerName(d.partnerName);
      if (d.contactName) setContactName(d.contactName);
      if (d.phone) setPhone(d.phone);
      if (d.email) setEmail(d.email);
      if (d.address) setAddress(d.address);
      if (d.taxCodeOrId) {
        if (isLabor) setIdCardNumber(d.taxCodeOrId.replace(/\D/g, ''));
        else setTaxCode(d.taxCodeOrId);
      }
      if (d.bankAccountNumber) setBankAccountNumber(d.bankAccountNumber);
      if (d.bankName) setBankName(d.bankName);
      if (d.bankAccountHolder || d.partnerName) {
        setBankAccountHolder(d.bankAccountHolder || d.partnerName);
      }
      if (d.items.length > 0) {
        setQuotationItems(d.items);
        setWorkScope(d.items.map((it) => it.name).join('; '));
        if (isLabor) {
          setLaborItems(
            d.items.map((it) => ({
              id: it.id,
              name: it.name,
              unit: it.unit || 'gói',
              quantity: it.quantity || 1,
              unitPriceNet:
                it.unitPrice || laborUnitPriceFromNet(it.totalAmount, it.quantity || 1),
              netAmount: it.totalAmount,
            }))
          );
        }
      }
      if (d.preTaxAmount > 0 && !isLabor) {
        setPreTaxAmount(d.preTaxAmount);
      } else if (d.totalAmount > 0 && !isLabor) {
        setPreTaxAmount(d.totalAmount);
      }
      if (!isLabor && d.vatPercent >= 0) {
        setVatPercent(d.vatPercent);
      }
      const noteParts = [
        d.refCode ? `Ref: ${d.refCode}` : '',
        d.paymentTerms ? `Thanh toán: ${d.paymentTerms}` : '',
        d.notes || '',
      ].filter(Boolean);
      if (noteParts.length > 0 && !notes.trim()) {
        setNotes(noteParts.join(' · '));
      }

      setShowValidation(true);
      setQuoteOcrNotice({
        type: 'success',
        text: `✨ AI đã đọc tự động ${ocr.extractedCount ?? 0} nhóm thông tin từ "${
          displayName || quotationFileName || 'file báo giá'
        }". Các trường còn thiếu được viền đỏ bên dưới để bạn bổ sung nhanh.`,
      });
    } catch (err) {
      setIsRunningQuoteOcr(false);
      setQuoteOcrProgressText('');
      setQuoteOcrNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi xử lý file báo giá.',
      });
    }
  };

  const handleUploadQuotation = async (file: File) => {
    quoteFileRef.current = file;
    setQuotationFileName(file.name);
    setIsUploadingQuote(true);
    setQuoteOcrNotice(null);
    try {
      const up = await uploadFileToNikkohStorage(file, 'field-proposals', project.id);
      if (up.ok && up.publicUrl) {
        setQuotationFileUrl(up.publicUrl);
        setQuotationFileName(up.fileName || file.name);
      }
      setIsUploadingQuote(false);

      // Immediately trigger AI OCR directly from local File (works even if Storage upload failed)
      await runQuotationOcr(file, up.fileName || file.name);
    } catch (err) {
      setIsUploadingQuote(false);
      setIsRunningQuoteOcr(false);
      setQuoteOcrNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi xử lý file báo giá.',
      });
    }
  };

  const handleUploadCccd = async (side: 'FRONT' | 'BACK', file: File) => {
    if (side === 'FRONT') {
      setIsUploadingFront(true);
      setFrontFile(file);
    } else {
      setIsUploadingBack(true);
      setBackFile(file);
    }
    try {
      const up = await uploadFileToNikkohStorage(file, 'purchase-orders', project.id);
      if (up.ok && up.publicUrl) {
        if (side === 'FRONT') setIdCardFrontUrl(up.publicUrl);
        else setIdCardBackUrl(up.publicUrl);
      }
    } finally {
      if (side === 'FRONT') setIsUploadingFront(false);
      else setIsUploadingBack(false);
    }
  };

  const handleRunCccdOcr = async () => {
    if (!frontFile && !backFile && !idCardFrontUrl && !idCardBackUrl) {
      setCccdOcrNotice({
        type: 'error',
        text: 'Vui lòng tải ít nhất 1 mặt ảnh CCCD trước khi quét AI.',
      });
      return;
    }
    setIsRunningCccdOcr(true);
    setCccdOcrNotice(null);
    try {
      const res = await extractCccdFromImages({
        frontFile,
        frontUrl: idCardFrontUrl,
        backFile,
        backUrl: idCardBackUrl,
      });
      if (!res.ok || !res.data) {
        setCccdOcrNotice({
          type: 'error',
          text: res.error || 'Chưa nhận diện được dữ liệu CCCD.',
        });
        return;
      }
      const d = res.data;
      if (d.fullName) {
        setPartnerName(d.fullName);
        if (!bankAccountHolder.trim()) setBankAccountHolder(d.fullName);
      }
      if (d.dateOfBirth) setPartnerDob(toVnDate(d.dateOfBirth));
      if (d.idNumber) setIdCardNumber(d.idNumber);
      if (d.issueDate) setIdCardDate(toVnDate(d.issueDate));
      if (d.issuePlace) setIdCardPlace(d.issuePlace);
      if (d.permanentAddress) setAddress(d.permanentAddress);
      const filled = [
        d.fullName,
        d.dateOfBirth,
        d.idNumber,
        d.issueDate,
        d.issuePlace,
        d.permanentAddress,
      ].filter(Boolean).length;
      setCccdOcrNotice({
        type: 'success',
        text: `Đã điền tự động ${filled} trường từ ảnh CCCD.`,
      });
    } finally {
      setIsRunningCccdOcr(false);
    }
  };

  const updateLaborItem = (
    idx: number,
    patch: Partial<LaborWorkItemInput>
  ) => {
    setLaborItems((prev) =>
      prev.map((item, i) => (i === idx ? syncLaborUnitPriceAndNet(item, patch) : item))
    );
  };

  const updateQuotationItem = (
    idx: number,
    patch: Partial<QuotationExtractedItem>
  ) => {
    setQuotationItems((prev) => {
      const next = prev.map((it, i) => {
        if (i !== idx) return it;
        const merged = { ...it, ...patch };
        if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
          merged.totalAmount = Math.round(
            (Number(merged.quantity) || 0) * (Number(merged.unitPrice) || 0)
          );
        }
        return merged;
      });
      const sum = next.reduce((s, x) => s + (Number(x.totalAmount) || 0), 0);
      if (sum > 0 && !isLabor) setPreTaxAmount(sum);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowValidation(true);
    if (!validation.ok) return;

    setIsSubmitting(true);
    try {
      const payload = buildDraftPoPayloadFromSmartProposal(project, {
        partnerType,
        partnerName: partnerName.trim(),
        contactName: isLabor ? partnerName.trim() : contactName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        taxCode: taxCode.trim(),
        partnerDob: partnerDob.trim(),
        idCardNumber: idCardNumber.replace(/\D/g, ''),
        idCardDate: idCardDate.trim(),
        idCardPlace: idCardPlace.trim(),
        idCardFrontUrl,
        idCardBackUrl,
        bankAccountNumber: bankAccountNumber.trim(),
        bankName: bankName.trim(),
        bankAccountHolder: (bankAccountHolder || partnerName).trim(),
        workScope: effectiveWorkScope,
        preTaxAmount: isLabor ? laborSummary.totalNet : preTaxAmount,
        vatPercent: isLabor ? 0 : vatPercent,
        laborItems: isLabor
          ? laborItems.filter((i) => i.name.trim() || i.netAmount > 0)
          : [],
        quotationItems: isLabor ? [] : quotationItems,
        quotationFileUrl: quotationFileUrl || undefined,
        quotationFileName: quotationFileName || undefined,
        isPaidFromAdvance,
        linkedAdvanceId: isPaidFromAdvance ? linkedAdvanceId || undefined : undefined,
        notes: notes.trim(),
        linkedContractorId: prefillBasePo?.linkedContractorId,
        explicitBasePo: prefillBasePo,
        submittedById: currentUser.id,
        submittedByName: currentUser.name,
      });

      const ok = await onSubmitDraftPo(payload);
      if (ok) {
        resetForm();
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const nonLaborVatAmount = Math.round((preTaxAmount * vatPercent) / 100);
  const nonLaborTotal = preTaxAmount + nonLaborVatAmount;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Đề xuất Phát sinh / Gửi PO mới"
    >
      <div
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-4 py-3.5 text-white sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400 shrink-0" />
              <h2 className="truncate text-sm font-bold tracking-tight sm:text-base">
                {prefillBasePo
                  ? `ĐỀ XUẤT PHÁT SINH — ${prefillBasePo.partnerName}`
                  : 'ĐỀ XUẤT PHÁT SINH / GỬI PO MỚI'}
              </h2>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-300">
              {project.code} · {project.name} — Tự động tạo <span className="font-semibold text-amber-300">PO Đề xuất</span> chuyển sang Purchasing xử lý
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
            <span className="hidden sm:inline">Đóng</span>
          </button>
        </div>

        {/* Banner phân luồng tự động Tình huống A vs Tình huống B */}
        {addendumRouting.mode !== 'NEW_FIRST_PACKAGE' && (
          <div
            data-testid="smart-proposal-addendum-routing-banner"
            className={`px-4 py-2 text-xs border-b flex flex-wrap items-center gap-2 sm:px-6 ${
              addendumRouting.mode === 'ATTACH_ADDENDUM'
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                addendumRouting.mode === 'ATTACH_ADDENDUM'
                  ? 'bg-sky-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {addendumRouting.badgeLabel}
            </span>
            <span className="min-w-0 font-medium">{addendumRouting.summaryText}</span>
          </div>
        )}

        {/* Thông báo khôi phục bản nháp tự lưu (chỉ hiện khi có nháp) */}
        {draftRestoredNotice && (
          <div className="flex items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/70 px-4 py-2 text-[11px] text-emerald-800 sm:px-6">
            <div className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>Đã khôi phục bản nháp tự lưu trên máy</span>
            </div>
            <button
              type="button"
              onClick={resetForm}
              className="underline font-semibold text-slate-600 hover:text-rose-600"
            >
              Xóa nháp
            </button>
          </div>
        )}

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-5">
          {/* Validation Banner */}
          {showValidation && !validation.ok && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    Vui lòng bổ sung {validation.missing.length} trường bắt buộc trước khi gửi lên Purchasing:
                  </p>
                  <p className="mt-1 text-rose-800">
                    {validation.missing.map((m) => m.label).join(' · ')}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Partner Type Selector */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">
              1. Loại đối tác / nhà cung cấp
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    type: 'SUBCONTRACTOR' as PoPartnerType,
                    label: 'Nhà thầu phụ',
                    sub: 'HĐTC · VAT',
                    icon: Building2,
                  },
                  {
                    type: 'SUPPLIER' as PoPartnerType,
                    label: 'Nhà cung cấp vật tư',
                    sub: 'PO / HĐTC · VAT',
                    icon: Package,
                  },
                  {
                    type: 'LABOR' as PoPartnerType,
                    label: 'Nhân công / Tổ thợ',
                    sub: 'Bắt buộc HĐGKTG · Net→Gross',
                    icon: HardHat,
                  },
                ]
              )
                .filter((opt) =>
                  currentUser.role === 'SITE_SUPERVISOR'
                    ? opt.type !== 'SUBCONTRACTOR'
                    : true
                )
                .map(({ type, label, sub, icon: Icon }) => {
                const active = partnerType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      setPartnerType(type);
                      if (type === 'LABOR') setVatPercent(0);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-amber-300' : 'text-slate-500'}`} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold">{label}</div>
                      <div className={`truncate text-[11px] ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                        {sub}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quotation Upload & AI OCR (luôn hiển thị cùng form nhập tay bên dưới) */}
          <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50/50 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <div className="rounded-lg bg-amber-100 p-2 text-amber-800">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    Tải lên File Báo giá (PDF / Ảnh chụp / Excel .xls/.xlsx)
                  </div>
                  <p className="text-xs text-slate-600">
                    Tùy chọn: tải file lên <span className="font-mono">nikkoh_files</span> để AI tự động trích xuất &amp; điền nhanh thông tin, hoặc nhập tay trực tiếp vào các mục bên dưới.
                  </p>
                </div>
              </div>

              <label className="inline-flex cursor-pointer shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-700">
                {isUploadingQuote || isRunningQuoteOcr ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {isUploadingQuote
                  ? 'Đang tải file...'
                  : isRunningQuoteOcr
                  ? quoteOcrProgressText || 'AI đang đọc báo giá...'
                  : quotationFileName
                  ? 'Đổi file báo giá'
                  : 'Chọn file & AI đọc ngay'}
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv,.docx,.doc,.rtf"
                  className="hidden"
                  disabled={isUploadingQuote || isRunningQuoteOcr}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadQuotation(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {(quotationFileName || quotationFileUrl) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-amber-600 shrink-0" />
                  <span className="truncate font-semibold text-slate-800">
                    {quotationFileName || 'File báo giá đính kèm'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="smart-proposal-quotation-ocr-btn"
                    disabled={isRunningQuoteOcr || isUploadingQuote}
                    onClick={() => {
                      const src = quoteFileRef.current || quotationFileUrl;
                      if (src) void runQuotationOcr(src, quotationFileName);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    {isRunningQuoteOcr ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>✨ AI Đọc Báo giá (Tự động điền)</span>
                  </button>
                  {quotationFileUrl && (
                    <a
                      href={quotationFileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline"
                    >
                      Xem file <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            )}

            {quoteOcrNotice && (
              <div
                className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${
                  quoteOcrNotice.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : quoteOcrNotice.type === 'warning'
                    ? 'border-amber-300 bg-amber-100/70 text-amber-900'
                    : 'border-rose-300 bg-rose-50 text-rose-900'
                }`}
              >
                {quoteOcrNotice.text}
              </div>
            )}
          </div>

          {/* Partner Information */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                2. Thông tin {isLabor ? 'Người nhận khoán / Tổ thợ' : 'Nhà thầu / Nhà cung cấp'}
              </h3>
              <span className="text-[11px] text-slate-500">
                Gõ để chọn nhanh từ Danh bạ đối tác
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {isLabor ? 'Họ và tên người nhận khoán *' : 'Tên đơn vị / công ty *'}
                </label>
                <PartnerAutocompleteInput
                  value={partnerName}
                  onChange={(val) => {
                    setPartnerName(val);
                    if (isLabor && !bankAccountHolder.trim()) {
                      setBankAccountHolder(val);
                    }
                  }}
                  onSelectPartner={handleSelectDirectoryPartner}
                  partners={directoryPartners}
                  filterGroup={partnerType}
                  placeholder={
                    isLabor
                      ? 'VD: NGUYỄN VĂN HÙNG (theo CCCD)'
                      : 'VD: Công ty TNHH Điện lạnh An Khang'
                  }
                  className={fieldCls('partnerName')}
                />
              </div>

              {!isLabor && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Người liên hệ *
                  </label>
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="VD: Anh Minh"
                    className={fieldCls('contactName')}
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Số điện thoại (Mobile) *
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="090x xxx xxx"
                  className={fieldCls('phone')}
                />
              </div>

              {!isLabor ? (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Mã số thuế (MST)
                    </label>
                    <input
                      type="text"
                      value={taxCode}
                      onChange={(e) => setTaxCode(e.target.value)}
                      placeholder="031xxxxxxx"
                      className={fieldCls()}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Email
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="sales@donvi.vn"
                      className={fieldCls()}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Ngày sinh (dd/mm/yyyy)
                    </label>
                    <input
                      type="text"
                      value={partnerDob}
                      onChange={(e) => setPartnerDob(e.target.value)}
                      placeholder="15/08/1988"
                      className={fieldCls()}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Số CCCD (đủ 12 số) *
                    </label>
                    <input
                      type="text"
                      value={idCardNumber}
                      onChange={(e) => setIdCardNumber(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="079088001234"
                      className={fieldCls('idCardNumber')}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Ngày cấp CCCD
                    </label>
                    <input
                      type="text"
                      value={idCardDate}
                      onChange={(e) => setIdCardDate(e.target.value)}
                      placeholder="20/11/2021"
                      className={fieldCls()}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Nơi cấp CCCD
                    </label>
                    <input
                      type="text"
                      value={idCardPlace}
                      onChange={(e) => setIdCardPlace(e.target.value)}
                      className={fieldCls()}
                    />
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {isLabor ? 'Địa chỉ thường trú (theo CCCD)' : 'Địa chỉ trụ sở'}
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/TP"
                  className={fieldCls()}
                />
              </div>
            </div>

            {/* Labor 2-sided CCCD Upload + AI OCR */}
            {isLabor && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-amber-950">
                    Ảnh CCCD 2 mặt (Bắt buộc cho Nhân công / Tổ thợ — mọi giá trị đều lập HĐGKTG)
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunCccdOcr()}
                    disabled={isRunningCccdOcr}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {isRunningCccdOcr ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    )}
                    ✨ Đọc dữ liệu từ ảnh CCCD
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {/* Front */}
                  <label
                    className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-3 text-center text-xs transition-colors ${
                      isMissing('idCardFrontUrl')
                        ? 'border-rose-500 bg-rose-50 text-rose-700'
                        : idCardFrontUrl
                        ? 'border-emerald-400 bg-white text-emerald-700'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'
                    }`}
                  >
                    {idCardFrontUrl ? (
                      <img
                        src={idCardFrontUrl}
                        alt="CCCD mặt trước"
                        className="mb-1.5 h-20 w-full rounded object-cover"
                      />
                    ) : null}
                    <span className="font-semibold">
                      {isUploadingFront
                        ? 'Đang tải mặt trước...'
                        : idCardFrontUrl
                        ? '✓ Đã có mặt trước (Bấm đổi)'
                        : '+ Tải CCCD mặt trước *'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadCccd('FRONT', f);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {/* Back */}
                  <label
                    className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-3 text-center text-xs transition-colors ${
                      isMissing('idCardBackUrl')
                        ? 'border-rose-500 bg-rose-50 text-rose-700'
                        : idCardBackUrl
                        ? 'border-emerald-400 bg-white text-emerald-700'
                        : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'
                    }`}
                  >
                    {idCardBackUrl ? (
                      <img
                        src={idCardBackUrl}
                        alt="CCCD mặt sau"
                        className="mb-1.5 h-20 w-full rounded object-cover"
                      />
                    ) : null}
                    <span className="font-semibold">
                      {isUploadingBack
                        ? 'Đang tải mặt sau...'
                        : idCardBackUrl
                        ? '✓ Đã có mặt sau (Bấm đổi)'
                        : '+ Tải CCCD mặt sau *'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadCccd('BACK', f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {cccdOcrNotice && (
                  <div
                    className={`rounded-lg px-2.5 py-1.5 text-xs ${
                      cccdOcrNotice.type === 'success'
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-rose-100 text-rose-900'
                    }`}
                  >
                    {cccdOcrNotice.text}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Scope & Amount */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              3. Hạng mục công việc &amp; Giá trị đề xuất
            </h3>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Nội dung / Phạm vi công việc chính *
              </label>
              <input
                type="text"
                value={workScope}
                onChange={(e) => setWorkScope(e.target.value)}
                placeholder={
                  isLabor
                    ? 'VD: Nhân công kéo dây điện & lắp đèn chiếu sáng tầng 1'
                    : 'VD: Cung cấp & thi công vách kính cường lực 10mm'
                }
                className={fieldCls('workScope')}
              />
            </div>

            {isLabor ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Bảng hạng mục nhân công (Nhập tiền thực trả Net) *
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLaborItems((prev) => [...prev, makeEmptyLaborItem()])
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3 w-3" /> Thêm hạng mục
                  </button>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[680px] text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-2.5 py-2 text-left font-semibold">Hạng mục</th>
                        <th className="w-16 px-2 py-2 text-center font-semibold">ĐVT</th>
                        <th className="w-16 px-2 py-2 text-right font-semibold">SL</th>
                        <th className="w-32 px-2 py-2 text-right font-semibold">Đơn giá Net</th>
                        <th className="w-36 px-2 py-2 text-right font-semibold">Thành tiền Net (VNĐ)</th>
                        <th className="w-8 px-1 py-2"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {laborItems.map((item, idx) => (
                        <tr key={item.id ?? idx}>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={item.name}
                              onChange={(e) =>
                                updateLaborItem(idx, { name: e.target.value })
                              }
                              placeholder="Mô tả công việc..."
                              className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={item.unit}
                              onChange={(e) =>
                                updateLaborItem(idx, { unit: e.target.value })
                              }
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-center text-xs"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={item.quantity}
                              onChange={(e) =>
                                updateLaborItem(idx, {
                                  quantity: Number(e.target.value) || 0,
                                })
                              }
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-right text-xs"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              min={0}
                              value={item.unitPriceNet || laborUnitPriceFromNet(item.netAmount, item.quantity) || ''}
                              onChange={(e) =>
                                updateLaborItem(idx, {
                                  unitPriceNet: Number(e.target.value) || 0,
                                })
                              }
                              placeholder="0"
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-right text-xs font-semibold"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              min={0}
                              value={item.netAmount || ''}
                              onChange={(e) =>
                                updateLaborItem(idx, {
                                  netAmount: Number(e.target.value) || 0,
                                })
                              }
                              placeholder="0"
                              className={`w-full rounded border px-1.5 py-1 text-right text-xs font-semibold ${
                                isMissing('amount')
                                  ? 'border-rose-400 bg-rose-50'
                                  : 'border-slate-200'
                              }`}
                            />
                          </td>
                          <td className="p-1 text-center">
                            {laborItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLaborItems((prev) =>
                                    prev.filter((_, i) => i !== idx)
                                  )
                                }
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Auto Net -> Gross preview */}
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-600">Tổng thực trả (Net):</span>
                    <div className="text-sm font-bold text-slate-900">
                      {fmtVnd(laborSummary.totalNet)}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-600">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Thuế TNCN (Miễn < 5 triệu — 0%):'
                        : 'Thuế TNCN 10% (Gross×10%):'}
                    </span>
                    <div
                      className={`text-sm font-bold ${
                        laborSummary.tncnTax === 0 ? 'text-emerald-700' : 'text-amber-800'
                      }`}
                    >
                      {fmtVnd(laborSummary.tncnTax)}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-600">
                      {laborSummary.totalNet > 0 && laborSummary.totalNet < 5_000_000
                        ? 'Tổng HĐGKTG (Gross = Net):'
                        : 'Tổng HĐGKTG (Gross = Net/0.9):'}
                    </span>
                    <div className="text-sm font-bold text-emerald-800">
                      {fmtVnd(laborSummary.totalGross)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {quotationItems.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full min-w-[540px] text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2 text-left font-semibold">
                            Hạng mục AI trích xuất ({quotationItems.length})
                          </th>
                          <th className="w-16 px-2 py-2 text-center font-semibold">ĐVT</th>
                          <th className="w-16 px-2 py-2 text-right font-semibold">KL</th>
                          <th className="w-28 px-2 py-2 text-right font-semibold">Đơn giá</th>
                          <th className="w-28 px-2 py-2 text-right font-semibold">Thành tiền</th>
                          <th className="w-8 px-1 py-2"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {quotationItems.map((it, idx) => (
                          <tr key={it.id}>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={it.name}
                                onChange={(e) =>
                                  updateQuotationItem(idx, { name: e.target.value })
                                }
                                className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="text"
                                value={it.unit}
                                onChange={(e) =>
                                  updateQuotationItem(idx, { unit: e.target.value })
                                }
                                className="w-full rounded border border-slate-200 px-1.5 py-1 text-center text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={it.quantity}
                                onChange={(e) =>
                                  updateQuotationItem(idx, {
                                    quantity: Number(e.target.value) || 0,
                                  })
                                }
                                className="w-full rounded border border-slate-200 px-1.5 py-1 text-right text-xs"
                              />
                            </td>
                            <td className="p-1.5">
                              <input
                                type="number"
                                min={0}
                                value={it.unitPrice}
                                onChange={(e) =>
                                  updateQuotationItem(idx, {
                                    unitPrice: Number(e.target.value) || 0,
                                  })
                                }
                                className="w-full rounded border border-slate-200 px-1.5 py-1 text-right text-xs"
                              />
                            </td>
                            <td className="p-1.5 text-right font-semibold text-slate-800">
                              {fmtVnd(it.totalAmount)}
                            </td>
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setQuotationItems((prev) =>
                                    prev.filter((_, i) => i !== idx)
                                  )
                                }
                                className="rounded p-1 text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Giá trị trước thuế (VNĐ) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={preTaxAmount || ''}
                      onChange={(e) => setPreTaxAmount(Number(e.target.value) || 0)}
                      placeholder="VD: 25000000"
                      className={fieldCls('amount')}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Thuế VAT (%)
                    </label>
                    <select
                      value={vatPercent}
                      onChange={(e) => setVatPercent(Number(e.target.value))}
                      className={fieldCls()}
                    >
                      <option value={0}>0% (Không VAT)</option>
                      <option value={5}>5%</option>
                      <option value={8}>8%</option>
                      <option value={10}>10%</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Tổng sau thuế
                    </label>
                    <div className="flex h-[38px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-bold text-emerald-700">
                      {fmtVnd(nonLaborTotal)}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Bank Info & Advance / Notes */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              4. Tài khoản thụ hưởng &amp; Ghi chú (nếu có)
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Số tài khoản
                </label>
                <input
                  type="text"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="Số tài khoản ngân hàng"
                  className={fieldCls()}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Ngân hàng / Chi nhánh
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="VD: Vietcombank - CN TP.HCM"
                  className={fieldCls()}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tên chủ tài khoản
                </label>
                <input
                  type="text"
                  value={bankAccountHolder}
                  onChange={(e) => setBankAccountHolder(e.target.value)}
                  placeholder="Mặc định theo tên đối tác"
                  className={fieldCls()}
                />
              </div>
            </div>

            {openAdvances.length > 0 && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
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
                  Đã thanh toán từ tiền tạm ứng công trường (không lập ĐNTT, không cộng trùng Tổng Thực Chi)
                </label>
                {isPaidFromAdvance && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="font-semibold text-blue-950 shrink-0">
                      Trừ vào khoản tạm ứng nào:
                    </label>
                    <select
                      value={linkedAdvanceId}
                      onChange={(e) => setLinkedAdvanceId(e.target.value)}
                      className="flex-1 min-w-[240px] rounded border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                    >
                      <option value="">-- Chọn hồ sơ tạm ứng công trường --</option>
                      {openAdvances.map((adv) => {
                        const summary = computeAdvanceReconciliation(adv, project);
                        const holder = adv.holderName || adv.createdByName;
                        return (
                          <option key={adv.id} value={adv.id}>
                            {adv.description} · {holder} · Tạm ứng:{' '}
                            {fmtVnd(adv.disbursedAmount || adv.requestedAmount)} (Còn lại:{' '}
                            {fmtVnd(summary.surplusAmount)})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Ghi chú cho Purchasing
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tiến độ giao hàng, điều khoản đặc biệt hoặc lưu ý nghiệm thu..."
                className={fieldCls()}
              />
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
          <div className="text-xs text-slate-500">
            Tự động lưu nháp trên máy · Tạo ngay <span className="font-semibold text-slate-800">PO Đề xuất</span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              data-testid="smart-po-submit-gui-btn"
              onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
              disabled={isSubmitting || isUploadingQuote || isRunningQuoteOcr}
              aria-label="GỬI đề xuất PO lên Purchasing"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-6 py-2 text-xs font-semibold tracking-wide uppercase text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              GỬI
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
