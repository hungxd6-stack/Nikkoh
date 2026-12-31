import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Split,
  Upload,
  X,
} from 'lucide-react';
import { PaymentRequest, Project, UserAccount } from '../types/nikkoh';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { generateClientDocumentPdfFile } from '../utils/clientPdfExport';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  buildFinalSettlementSaveUpdates,
  buildPaymentRequestPdfFilename,
  computeFinalSettlementDnttBreakdown,
  computePoDnttRemainingSummary,
  findSettlementRemainderCoveredByOtherPo,
  shouldCreateSettlementFollowUpInstallment,
  ConfirmPaymentRequestPaidPayload,
  CreateAdHocPaymentRequestPayload,
  stripRemainderSuffix,
  UpsertPaymentRequestPayload,
} from '../utils/paymentRequests';
import {
  canAccountantApproveContractPrint,
  canAdjustPaymentRequestAmount,
  canConfirmPaymentRequestPaid,
  canUnlockPostPaymentAdjustment,
} from '../utils/permissions';
import {
  buildBankTransferMemo,
  computePoFinancials,
  resolveLaborTncnRateForPo,
  resolvePoBankCode,
} from '../utils/purchaseOrders';
import { isPoSettledOrCancelled, resolveDnttDisbursementLabel } from '../utils/poAddendumWorkflow';
import { COMPANY_LEGAL_NAME } from '../utils/companyInfo';
import {
  calculateLockedPoTaxBreakdown,
  normalizePoTaxRatePercent,
} from '../utils/poTaxFormula';
import { prepareAutoCompactPrint } from '../utils/vietnameseNfc';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { CurrencyInput } from './CurrencyInput';
import { NikkohLogo } from './NikkohLogo';
import { AccountantPaymentConfirmModal } from './AccountantPaymentConfirmModal';
import {
  canAccountantConfirmDnttPaidNow,
  canAccountantSignDnttNow,
  canApproveAsDirector,
  canDirectorApproveDnttNow,
  canSubmitDocumentForApproval,
  evaluateDnttPoLimit,
  isDnttAccountantSigned,
  isDnttPurchasingSigned,
  isPoUnlockedForDntt,
  resolveDnttFooterSignatures,
} from '../utils/documentApprovals';
import { ApprovedRedStamp } from './ApprovedRedStamp';
import { AuditLogEntry, FieldAuditTriangleBadge } from './FieldAuditTriangleBadge';
import { PaidRedStamp } from './PaidRedStamp';

interface PaymentRequestPdfModalProps {
  project: Project;
  paymentRequest: PaymentRequest;
  currentUser: UserAccount;
  users?: UserAccount[];
  companyLogoUrl?: string;
  canEdit: boolean;
  onClose: () => void;
  onSaveDetails: (
    requestId: string,
    updates: UpsertPaymentRequestPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onCompleteRequest: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantApprovePrint?: (
    requestId: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onApproveDnttTier?: (
    requestId: string,
    tier: 'ACCOUNTANT' | 'TECHNICAL' | 'DIRECTOR'
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onAccountantReturn?: (
    requestId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onConfirmPaid: (
    requestId: string,
    payload: ConfirmPaymentRequestPaidPayload
  ) =>
    | Promise<{
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      }>
    | {
        ok: boolean;
        error?: string;
        remainderPaymentRequest?: PaymentRequest;
      };
  onOpenRemainderRequest?: (remainderRequestId: string) => void;
  onOpenPo?: () => void;
  onOpenContract?: () => void;
  siblingPaymentRequests?: PaymentRequest[];
  onSelectSiblingRequest?: (requestId: string) => void;
  onCreateAdHocPaymentRequest?: (
    poId: string,
    payload: CreateAdHocPaymentRequestPayload
  ) =>
    | Promise<{ ok: boolean; error?: string; paymentRequest?: PaymentRequest }>
    | { ok: boolean; error?: string; paymentRequest?: PaymentRequest };
  onOpenAddendumDraft?: (prefill?: {
    deltaGross: number;
    workScope?: string;
    note?: string;
  }) => void;
  embedded?: boolean;
  isUnsavedDraft?: boolean;
  isPoApprovedForDntt?: boolean;
  defaultEditMode?: boolean;
}

function splitIsoDate(iso: string): { dd: string; mm: string; yyyy: string } {
  const clean = (iso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  return { dd, mm, yyyy };
}

function formatNumberPlain(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(value) || 0));
}

function formatSignedNumberPlain(value: number): string {
  const rounded = Math.round(Number(value) || 0);
  if (rounded > 0) return `+${formatNumberPlain(rounded)}`;
  if (rounded < 0) return `-${formatNumberPlain(Math.abs(rounded))}`;
  return '0';
}

function formatSignedDateTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

const AutoGrowTextarea: React.FC<{
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  printClassName?: string;
}> = ({ value, onChange, placeholder, className = '', printClassName = '' }) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const adjustHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 22)}px`;
  }, []);

  useEffect(() => {
    adjustHeight();
    const raf = window.requestAnimationFrame(adjustHeight);
    window.addEventListener('resize', adjustHeight);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', adjustHeight);
    };
  }, [value, adjustHeight]);

  return (
    <>
      <textarea
        ref={ref}
        rows={1}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`resize-none overflow-hidden leading-snug whitespace-pre-wrap break-words print:hidden ${className}`}
      />
      <span
        className={`hidden print:inline whitespace-pre-wrap break-words leading-snug ${
          printClassName || className
        }`}
      >
        {value || placeholder || '—'}
      </span>
    </>
  );
};

interface DnttCustomLabels {
  titleEn: string;
  titleVi: string;
  subtitleNote: string;
  bankHeading: string;
}

const DNTT_CUSTOM_LABELS_PREFIX = 'nikkoh_dntt_custom_labels_v1:';

function loadDnttCustomLabels(requestId: string): Partial<DnttCustomLabels> {
  if (typeof window === 'undefined' || !requestId) return {};
  try {
    const raw = window.localStorage.getItem(`${DNTT_CUSTOM_LABELS_PREFIX}${requestId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<DnttCustomLabels>) : {};
  } catch {
    return {};
  }
}

function saveDnttCustomLabels(requestId: string, labels: DnttCustomLabels): void {
  if (typeof window === 'undefined' || !requestId) return;
  try {
    window.localStorage.setItem(`${DNTT_CUSTOM_LABELS_PREFIX}${requestId}`, JSON.stringify(labels));
  } catch {
    // ignore storage quota errors
  }
}

type FreeEditEntry = { origText: string; newText: string };
const DNTT_FREE_EDIT_PREFIX = 'nikkoh_dntt_free_edit_v1:';
const FREE_EDIT_TAGS = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'P',
  'SPAN',
  'DIV',
  'TH',
  'TD',
  'LI',
  'STRONG',
  'EM',
  'B',
  'I',
  'U',
  'SMALL',
  'LABEL',
  'CAPTION',
  'DT',
  'DD',
]);

function getDnttFreeEditPath(root: HTMLElement, el: HTMLElement): string {
  const parts: string[] = [];
  let cur: HTMLElement | null = el;
  while (cur && cur !== root) {
    const parent: HTMLElement | null = cur.parentElement;
    if (!parent) break;
    const sameTagSiblings = Array.from(parent.children).filter(
      (c) => c.tagName === cur!.tagName
    );
    const idx = sameTagSiblings.indexOf(cur);
    parts.push(`${cur.tagName}:${idx}`);
    cur = parent;
  }
  return parts.reverse().join('/');
}

function getDnttEditableLeaves(root: HTMLElement): HTMLElement[] {
  const results: HTMLElement[] = [];
  const all = root.querySelectorAll<HTMLElement>('*');
  for (const el of Array.from(all)) {
    if (!FREE_EDIT_TAGS.has(el.tagName)) continue;
    if (el.children.length > 0) continue;
    if (!(el.textContent || '').trim()) continue;
    if (el.closest('button, input, textarea, select, .no-print, [data-no-free-edit]')) {
      continue;
    }
    results.push(el);
  }
  return results;
}

function loadDnttFreeEditMap(requestId: string): Record<string, FreeEditEntry> {
  if (typeof window === 'undefined' || !requestId) return {};
  try {
    const raw = window.localStorage.getItem(`${DNTT_FREE_EDIT_PREFIX}${requestId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, FreeEditEntry>) : {};
  } catch {
    return {};
  }
}

function saveDnttFreeEditMap(requestId: string, map: Record<string, FreeEditEntry>): void {
  if (typeof window === 'undefined' || !requestId) return;
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(`${DNTT_FREE_EDIT_PREFIX}${requestId}`);
    } else {
      window.localStorage.setItem(`${DNTT_FREE_EDIT_PREFIX}${requestId}`, JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

const BANK_RECEIPT_TAG_REGEX = /\[BIEN_LAI:(https?:\/\/[^\]]+|data:[^\]]+)\]/i;

function extractBankReceiptUrl(noteText?: string | null): string {
  if (!noteText) return '';
  const match = noteText.match(BANK_RECEIPT_TAG_REGEX);
  return match ? match[1].trim() : '';
}

function stripBankReceiptTag(noteText?: string | null): string {
  if (!noteText) return '';
  return noteText.replace(BANK_RECEIPT_TAG_REGEX, '').replace(/\s*\|\s*$/, '').trim();
}

function composeAdjustmentNoteWithReceipt(plainNote: string, receiptUrl: string): string {
  const cleanNote = stripBankReceiptTag(plainNote);
  const cleanUrl = receiptUrl.trim();
  if (!cleanUrl) return cleanNote;
  return cleanNote ? `${cleanNote} | [BIEN_LAI:${cleanUrl}]` : `[BIEN_LAI:${cleanUrl}]`;
}

export const PaymentRequestPdfModal: React.FC<PaymentRequestPdfModalProps> = ({
  project,
  paymentRequest,
  currentUser,
  users = [],
  companyLogoUrl,
  canEdit,
  onClose,
  onSaveDetails,
  onCompleteRequest,
  onAccountantApprovePrint,
  onApproveDnttTier,
  onAccountantReturn,
  onConfirmPaid,
  onOpenRemainderRequest,
  onOpenPo,
  onOpenContract,
  siblingPaymentRequests,
  onSelectSiblingRequest,
  onCreateAdHocPaymentRequest,
  embedded = false,
  isUnsavedDraft = false,
  isPoApprovedForDntt,
  defaultEditMode = false,
}) => {
  const canConfirmPaid = canConfirmPaymentRequestPaid(currentUser, project);
  const canAccountantApprove = canAccountantApproveContractPrint(currentUser, project);
  const canAdjustAmount = canAdjustPaymentRequestAmount(currentUser);
  const isPaid = paymentRequest.status === 'PAID';
  const linkedPoForLock = useMemo(
    () => (project.purchaseOrders ?? []).find((p) => p.id === paymentRequest.poId),
    [project.purchaseOrders, paymentRequest.poId]
  );
  const dnttDisbursementLabel = resolveDnttDisbursementLabel(
    paymentRequest,
    linkedPoForLock,
    project.paymentRequests ?? []
  );
  const poApprovedForDntt =
    typeof isPoApprovedForDntt === 'boolean'
      ? isPoApprovedForDntt
      : isPaid || !linkedPoForLock || isPoUnlockedForDntt(linkedPoForLock);
  const limitEval = useMemo(
    () => evaluateDnttPoLimit(project, paymentRequest),
    [project, paymentRequest]
  );
  const isDirectorApproved = Boolean(paymentRequest.directorApproval);
  const isOverPoLimitWaitingDirector = Boolean(
    poApprovedForDntt && limitEval.isOverPoLimit && !isDirectorApproved && !isPaid
  );
  const isPurchasingSubmitted = isDnttPurchasingSigned(paymentRequest);
  const isAccountantSigned = isDnttAccountantSigned(paymentRequest);
  const canAccountantSignNow = Boolean(
    poApprovedForDntt &&
      onApproveDnttTier &&
      canAccountantSignDnttNow(paymentRequest, currentUser, isUnsavedDraft)
  );
  const canDirectorApproveNow = Boolean(
    (poApprovedForDntt || isPaid) &&
      onApproveDnttTier &&
      canDirectorApproveDnttNow(paymentRequest, currentUser, isUnsavedDraft)
  );
  const isDirectorWaitingPriorSignatures = Boolean(
    !isUnsavedDraft &&
      poApprovedForDntt &&
      canApproveAsDirector(currentUser) &&
      !isDirectorApproved &&
      !isPaid &&
      !canDirectorApproveNow
  );
  const canConfirmPaidNow = Boolean(
    poApprovedForDntt &&
      canAccountantConfirmDnttPaidNow(
        paymentRequest,
        currentUser,
        project,
        isUnsavedDraft
      )
  );
  const canRequesterRoleSubmit = canSubmitDocumentForApproval(currentUser, project, users);
  const canSubmitDntt = Boolean(
    !isUnsavedDraft &&
      poApprovedForDntt &&
      canRequesterRoleSubmit &&
      !isPurchasingSubmitted &&
      !isDirectorApproved &&
      !isPaid
  );
  const isPostPayAdjUnlocked = canUnlockPostPaymentAdjustment(currentUser);
  const canMutateDntt = Boolean(
    currentUser.role === 'SUPER_ADMIN' ||
      ((canEdit || isPostPayAdjUnlocked) &&
        poApprovedForDntt &&
        (isPostPayAdjUnlocked || (!isPaid && !isDirectorApproved)))
  );
  const isApprovedForPrint =
    Boolean(paymentRequest.accountantApprovedForPrint) ||
    isAccountantSigned ||
    isDirectorApproved ||
    paymentRequest.status === 'APPROVED_WAITING_PAYMENT' ||
    isPaid;
  const canExportPdf =
    isApprovedForPrint ||
    paymentRequest.status === 'COMPLETED' ||
    canAccountantApprove ||
    Boolean(defaultEditMode);

  const {
    requesterSigUrl,
    requesterName,
    acctSigUrl,
    acctName,
    dirSigUrl,
    dirName,
    showDirectorApprovedStamp,
    directorApprovedDate,
  } = useMemo(
    () => resolveDnttFooterSignatures(paymentRequest, users, linkedPoForLock),
    [paymentRequest, users, linkedPoForLock]
  );

  useEffect(() => {
    if (embedded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, embedded]);

  const [showReturnBox, setShowReturnBox] = useState(false);
  const [returnReason, setReturnReason] = useState('');

  const [editMode, setEditMode] = useState(Boolean(defaultEditMode && canMutateDntt));
  useEffect(() => {
    if (defaultEditMode && canMutateDntt) {
      setEditMode(true);
    }
  }, [defaultEditMode, canMutateDntt, paymentRequest.id]);
  const [saving, setSaving] = useState(false);
  const [sigActionBusy, setSigActionBusy] = useState<string | null>(null);
  const [directorReturnOpen, setDirectorReturnOpen] = useState(false);
  const [directorReturnReason, setDirectorReturnReason] = useState('');
  const [inlineDirty, setInlineDirty] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  useEffect(() => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setCreatedRemainderReq(null);
  }, [paymentRequest.id]);
  const [createdRemainderReq, setCreatedRemainderReq] = useState<PaymentRequest | null>(
    null
  );

  const [dnttLabels, setDnttLabels] = useState<DnttCustomLabels>(() => {
    const saved = loadDnttCustomLabels(paymentRequest.id);
    return {
      titleEn: saved.titleEn || 'REQUEST FOR PAYMENT',
      titleVi: saved.titleVi || 'ĐỀ NGHỊ THANH TOÁN',
      subtitleNote:
        saved.subtitleNote ||
        '(Số tiền thanh toán được xác định theo bảng kê chi tiết bên dưới)',
      bankHeading:
        saved.bankHeading ||
        'Thông tin tài khoản nhận thanh toán / Bank Account Details:',
    };
  });

  const canFreeEditDntt =
    (currentUser.role === 'PURCHASING' ||
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'SUPER_ADMIN') &&
    !isUnsavedDraft;
  const dnttSheetRef = useRef<HTMLDivElement | null>(null);
  const [freeEditActive, setFreeEditActive] = useState(false);
  const [freeEditCount, setFreeEditCount] = useState<number>(
    () => Object.keys(loadDnttFreeEditMap(paymentRequest.id)).length
  );
  const freeEditMapRef = useRef<Record<string, FreeEditEntry>>(
    loadDnttFreeEditMap(paymentRequest.id)
  );

  useEffect(() => {
    const loaded = loadDnttFreeEditMap(paymentRequest.id);
    freeEditMapRef.current = loaded;
    setFreeEditCount(Object.keys(loaded).length);
  }, [paymentRequest.id]);

  // Replay saved Word/Excel leaf edits onto the sheet without breaking React inputs/stamps
  useEffect(() => {
    const root = dnttSheetRef.current;
    if (!root) return;
    const savedMap = freeEditMapRef.current;
    const leaves = getDnttEditableLeaves(root);

    const onBlur = (ev: Event) => {
      const el = ev.currentTarget as HTMLElement;
      const key = getDnttFreeEditPath(root, el);
      const origText = el.dataset.feOrigText ?? '';
      const newText = el.textContent ?? '';
      if (newText !== origText) {
        freeEditMapRef.current = {
          ...freeEditMapRef.current,
          [key]: { origText, newText },
        };
      } else {
        const next = { ...freeEditMapRef.current };
        delete next[key];
        freeEditMapRef.current = next;
      }
      saveDnttFreeEditMap(paymentRequest.id, freeEditMapRef.current);
      setFreeEditCount(Object.keys(freeEditMapRef.current).length);
      setInlineDirty(true);
    };

    for (const el of leaves) {
      const key = getDnttFreeEditPath(root, el);
      if (el.dataset.feOrigText === undefined) {
        el.dataset.feOrigText = el.textContent ?? '';
      }
      const saved = savedMap[key];
      if (
        saved &&
        (el.textContent === saved.origText || el.dataset.feOrigText === saved.origText) &&
        el.textContent !== saved.newText
      ) {
        el.textContent = saved.newText;
      }

      if (freeEditActive && canFreeEditDntt) {
        el.setAttribute('contenteditable', 'true');
        el.setAttribute('spellcheck', 'false');
        el.classList.add('nikkoh-fe-leaf');
        el.addEventListener('blur', onBlur);
      } else {
        el.removeAttribute('contenteditable');
        el.classList.remove('nikkoh-fe-leaf');
      }
    }

    return () => {
      for (const el of leaves) {
        el.removeEventListener('blur', onBlur);
      }
    };
  }, [freeEditActive, canFreeEditDntt, paymentRequest.id, dnttLabels]);

  const flushAndSaveDnttFreeEdits = () => {
    const root = dnttSheetRef.current;
    if (!root) return;
    const nextMap = { ...freeEditMapRef.current };
    for (const el of getDnttEditableLeaves(root)) {
      const key = getDnttFreeEditPath(root, el);
      const origText = el.dataset.feOrigText ?? (el.textContent ?? '');
      const newText = el.textContent ?? '';
      if (newText !== origText) {
        nextMap[key] = { origText, newText };
      }
    }
    freeEditMapRef.current = nextMap;
    saveDnttFreeEditMap(paymentRequest.id, nextMap);
    setFreeEditCount(Object.keys(nextMap).length);
  };

  const handleResetDnttFreeEdits = () => {
    const root = dnttSheetRef.current;
    if (root) {
      for (const el of getDnttEditableLeaves(root)) {
        if (el.dataset.feOrigText !== undefined) {
          el.textContent = el.dataset.feOrigText;
        }
      }
    }
    freeEditMapRef.current = {};
    saveDnttFreeEditMap(paymentRequest.id, {});
    setFreeEditCount(0);
    setFreeEditActive(false);
    setSuccessMsg('Đã khôi phục toàn bộ văn bản gốc trên phiếu ĐNTT.');
  };

  // Editable ĐNTT form fields
  const [projectTitleHeader, setProjectTitleHeader] = useState(
    paymentRequest.projectTitleHeader
  );
  const [basisType, setBasisType] = useState<'CONTRACT' | 'PO'>(
    paymentRequest.basisType
  );
  const [contractNumber, setContractNumber] = useState(paymentRequest.contractNumber);
  const [contractDate, setContractDate] = useState(paymentRequest.contractDate);
  const [partnerName, setPartnerName] = useState(paymentRequest.partnerName);
  const [contractTotalAmount, setContractTotalAmount] = useState(
    paymentRequest.contractTotalAmount
  );
  const [installmentPercent, setInstallmentPercent] = useState(
    paymentRequest.installmentPercent
  );
  const [requestedAmount, setRequestedAmount] = useState(
    paymentRequest.requestedAmount
  );
  const [actualPaymentAmount, setActualPaymentAmount] = useState(
    paymentRequest.actualPaymentAmount
  );
  const [note, setNote] = useState(paymentRequest.note);
  const [bankAccountNumber, setBankAccountNumber] = useState(
    paymentRequest.bankAccountNumber
  );
  const [beneficiaryName, setBeneficiaryName] = useState(
    paymentRequest.beneficiaryName
  );
  const [bankName, setBankName] = useState(paymentRequest.bankName);
  const [requestDate, setRequestDate] = useState(paymentRequest.requestDate);
  const [paidDate, setPaidDate] = useState(paymentRequest.paidDate || '');
  const [voucherNumber, setVoucherNumber] = useState(paymentRequest.voucherNumber || '');

  // Accountant payment confirmation inputs (Bank reconciliation ready)
  const todayIso = new Date().toISOString().slice(0, 10);
  const [acctPayAmount, setAcctPayAmount] = useState<number>(
    paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount
  );
  const [acctPayDate, setAcctPayDate] = useState<string>(todayIso);
  const [acctVoucherNo, setAcctVoucherNo] = useState<string>(paymentRequest.voucherNumber || '');
  const [acctAdjNote, setAcctAdjNote] = useState<string>(
    stripBankReceiptTag(paymentRequest.accountantAdjustmentNote)
  );
  const [acctReceiptUrl, setAcctReceiptUrl] = useState<string>(
    extractBankReceiptUrl(paymentRequest.accountantAdjustmentNote) ||
      extractBankReceiptUrl(paymentRequest.note)
  );
  const [acctReceiptName, setAcctReceiptName] = useState<string>('');
  const [uploadingReceipt, setUploadingReceipt] = useState<boolean>(false);
  const [showPayConfirmModal, setShowPayConfirmModal] = useState<boolean>(false);

  const hasVatOnLinkedPo = linkedPoForLock
    ? Number(linkedPoForLock.vatPercent || 0) > 0
    : true;

  useEffect(() => {
    setProjectTitleHeader(paymentRequest.projectTitleHeader);
    setBasisType(paymentRequest.basisType);
    setContractNumber(paymentRequest.contractNumber);
    setContractDate(paymentRequest.contractDate);
    setPartnerName(paymentRequest.partnerName);
    setContractTotalAmount(installmentContractTotalAmount);
    setInstallmentPercent(paymentRequest.installmentPercent);
    setRequestedAmount(paymentRequest.requestedAmount);
    setActualPaymentAmount(paymentRequest.actualPaymentAmount);
    setNote(paymentRequest.note);
    setBankAccountNumber(paymentRequest.bankAccountNumber);
    setBeneficiaryName(paymentRequest.beneficiaryName);
    setBankName(paymentRequest.bankName);
    setRequestDate(paymentRequest.requestDate);
    setPaidDate(paymentRequest.paidDate || '');
    setVoucherNumber(paymentRequest.voucherNumber || '');
    setAcctPayAmount(paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount);
    setAcctVoucherNo(paymentRequest.voucherNumber || '');
    setAcctAdjNote(stripBankReceiptTag(paymentRequest.accountantAdjustmentNote));
    setAcctReceiptUrl(
      extractBankReceiptUrl(paymentRequest.accountantAdjustmentNote) ||
        extractBankReceiptUrl(paymentRequest.note)
    );
    setAcctReceiptName('');
    setInlineDirty(false);
    setDirectorReturnOpen(false);
    setDirectorReturnReason('');
    const savedLabels = loadDnttCustomLabels(paymentRequest.id);
    setDnttLabels({
      titleEn: savedLabels.titleEn || 'REQUEST FOR PAYMENT',
      titleVi: savedLabels.titleVi || 'ĐỀ NGHỊ THANH TOÁN',
      subtitleNote:
        savedLabels.subtitleNote ||
        '(Số tiền thanh toán được xác định theo bảng kê chi tiết bên dưới)',
      bankHeading:
        savedLabels.bankHeading ||
        'Thông tin tài khoản nhận thanh toán / Bank Account Details:',
    });
    setErrorMsg(null);
  }, [paymentRequest]);

  useEffect(() => {
    if (embedded) return;
    document.body.classList.add('nikkoh-print-modal-open');
    return () => {
      document.body.classList.remove('nikkoh-print-modal-open');
    };
  }, [embedded]);

  const dateParts = splitIsoDate(requestDate);
  const isDraft = paymentRequest.status === 'DRAFT';
  const postEditedSet = useMemo(
    () => new Set(paymentRequest.postCompletionEditedFields ?? []),
    [paymentRequest.postCompletionEditedFields]
  );
  const syncedSet = useMemo(
    () => new Set(paymentRequest.poSyncedFields ?? []),
    [paymentRequest.poSyncedFields]
  );

  const getFieldAuditLogs = useCallback(
    (fieldKeyOrKeys: string | string[]): AuditLogEntry[] => {
      const keys = new Set(Array.isArray(fieldKeyOrKeys) ? fieldKeyOrKeys : [fieldKeyOrKeys]);
      return (paymentRequest.editHistory ?? [])
        .filter((l) => keys.has(l.fieldKey))
        .map((l) => ({
          id: l.id,
          fieldKey: l.fieldKey,
          fieldLabel: l.fieldLabel,
          oldValue: l.oldValue,
          newValue: l.newValue,
          editedBy: l.editedBy,
          editedByRole: l.editedByRole,
          editedById: l.editedById,
          editedAt: l.editedAt,
        }));
    },
    [paymentRequest.editHistory]
  );

  const renderFieldPin = (
    fieldKeyOrKeys: string | string[],
    titleHint?: string,
    testId?: string
  ) => {
    const logs = getFieldAuditLogs(fieldKeyOrKeys);
    if (logs.length === 0) return null;
    return (
      <FieldAuditTriangleBadge
        logs={logs}
        users={users}
        titleHint={titleHint}
        testId={testId}
        className="ml-1 -mt-0.5"
      />
    );
  };

  const fieldHighlight = (fieldKey: string, isYellowDraftTemplate = false): string => {
    if (isPaid) return '';
    if (!isApprovedForPrint && (isYellowDraftTemplate || isDraft || syncedSet.has(fieldKey))) {
      return 'nikkoh-review-highlight';
    }
    return '';
  };

  const handlePrintCleanPdf = () => {
    const prevTitle = document.title;
    document.title = buildPaymentRequestPdfFilename({
      ...paymentRequest,
      partnerName,
      requestDate,
    });
    const sheetEl = document.querySelector('[data-testid="payment-request-pdf-modal"] .print-only-sheet') as HTMLElement | null;
    const cleanupCompact = prepareAutoCompactPrint(sheetEl);
    const restore = () => {
      document.title = prevTitle;
      cleanupCompact();
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  };

  const handleAccountantApprovePrint = async () => {
    if (!onAccountantApprovePrint) return;
    setSaving(true);
    setErrorMsg(null);
    const res = await onAccountantApprovePrint(paymentRequest.id);
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể xác nhận duyệt in PDF ĐNTT.');
      return;
    }
    setShowReturnBox(false);
    setSuccessMsg('Kế toán đã xác nhận duyệt ĐNTT — đã mở khóa xuất PDF sạch.');
  };

  const handleAccountantReturn = async () => {
    if (!onAccountantReturn) return;
    if (!returnReason.trim()) {
      setErrorMsg('Vui lòng nhập lý do trả lại để Purchasing chỉnh sửa.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    const res = await onAccountantReturn(paymentRequest.id, returnReason.trim());
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể trả lại ĐNTT.');
      return;
    }
    setShowReturnBox(false);
    setReturnReason('');
    setSuccessMsg('Đã trả lại phiếu ĐNTT cho Purchasing chỉnh sửa.');
  };

  const linkedPo = useMemo(
    () => (project.purchaseOrders ?? []).find((p) => p.id === paymentRequest.poId),
    [project.purchaseOrders, paymentRequest.poId]
  );
  const rootPo = useMemo(() => {
    if (!linkedPo) return undefined;
    if (linkedPo.isAddendum && linkedPo.parentPoId) {
      return (
        (project.purchaseOrders ?? []).find((p) => p.id === linkedPo.parentPoId) ??
        linkedPo
      );
    }
    return linkedPo;
  }, [linkedPo, project.purchaseOrders]);
  const poContractTotalAmount = rootPo
    ? computePoFinancials(rootPo).totalAmount
    : paymentRequest.contractTotalAmount;
  const isFirstInstallmentView =
    (paymentRequest.installmentOrder || 1) <= 1 && !paymentRequest.isAdHocSplit;
  const installmentContractTotalAmount = isFirstInstallmentView
    ? poContractTotalAmount
    : paymentRequest.contractTotalAmount;
  const sheetContractTotalAmount =
    isFirstInstallmentView && !inlineDirty
      ? installmentContractTotalAmount
      : contractTotalAmount;

  useEffect(() => {
    if (!inlineDirty) {
      setContractTotalAmount(installmentContractTotalAmount);
    }
  }, [installmentContractTotalAmount, inlineDirty, paymentRequest.id]);
  const isLaborContract = Boolean(
    paymentRequest.isLaborTncnContract || linkedPo?.partnerType === 'LABOR'
  );

  // Trường hợp A: Nghiệm thu khối lượng thực tế Tăng / Giảm của HĐ gốc ngay tại Đợt Quyết toán
  const savedSettlementBreakdown = useMemo(
    () => computeFinalSettlementDnttBreakdown(project, linkedPo, paymentRequest),
    [project, linkedPo, paymentRequest]
  );
  const [settlementInputAmount, setSettlementInputAmount] = useState<number>(
    savedSettlementBreakdown.actualBaseAcceptanceAmount
  );
  const [settlementInputNote, setSettlementInputNote] = useState<string>(
    savedSettlementBreakdown.volumeAdjustmentNote
  );
  const [settlementDirty, setSettlementDirty] = useState<boolean>(false);

  useEffect(() => {
    setSettlementInputAmount(savedSettlementBreakdown.actualBaseAcceptanceAmount);
    setSettlementInputNote(savedSettlementBreakdown.volumeAdjustmentNote);
    setSettlementDirty(false);
  }, [
    paymentRequest.id,
    savedSettlementBreakdown.actualBaseAcceptanceAmount,
    savedSettlementBreakdown.volumeAdjustmentNote,
  ]);

  const settlementBreakdown = useMemo(
    () =>
      settlementDirty && (!isPaid || isPostPayAdjUnlocked)
        ? computeFinalSettlementDnttBreakdown(project, linkedPo, paymentRequest, {
            actualBaseAcceptanceAmount: settlementInputAmount,
            volumeAdjustmentNote: settlementInputNote,
          })
        : savedSettlementBreakdown,
    [
      settlementDirty,
      isPaid,
      isPostPayAdjUnlocked,
      project,
      linkedPo,
      paymentRequest,
      settlementInputAmount,
      settlementInputNote,
      savedSettlementBreakdown,
    ]
  );

  const poFullySettled = Boolean(
    linkedPoForLock &&
      linkedPoForLock.status !== 'CANCELLED' &&
      isPoSettledOrCancelled(linkedPoForLock, project.paymentRequests ?? [])
  );
  const canEditFinalSettlement =
    !poFullySettled &&
    (!isPaid || isPostPayAdjUnlocked) &&
    !isUnsavedDraft &&
    (settlementBreakdown.isFinalStage || isFirstInstallmentView) &&
    (canEdit || isPostPayAdjUnlocked) &&
    (currentUser.role === 'PURCHASING' ||
      currentUser.role === 'ACCOUNTANT' ||
      currentUser.role === 'SUPER_ADMIN');

  const showFinalSettlementTable =
    !isFirstInstallmentView &&
    settlementBreakdown.isFinalStage &&
    Boolean(linkedPo) &&
    (!isLaborContract ||
      settlementBreakdown.hasVolumeAdjustment ||
      settlementBreakdown.hasAddendums ||
      settlementBreakdown.priorPaidTotal > 0);

  const showMultiInstallmentTable = Boolean(
    !isFirstInstallmentView &&
      linkedPo &&
      (showFinalSettlementTable || settlementBreakdown.isMultiInstallmentView)
  );

  const displayedActualAmount =
    editMode || inlineDirty
      ? actualPaymentAmount
      : isPaid
      ? paymentRequest.actualPaymentAmount
      : showFinalSettlementTable
      ? settlementBreakdown.thisTimePayment
      : paymentRequest.actualPaymentAmount;

  const laborTncnRate = linkedPo
    ? normalizePoTaxRatePercent(
        typeof linkedPo.hdgktgData?.liquidationTncnRate === 'number' &&
          Number.isFinite(linkedPo.hdgktgData.liquidationTncnRate)
          ? linkedPo.hdgktgData.liquidationTncnRate
          : typeof linkedPo.laborTncnTax === 'number' &&
            linkedPo.laborTncnTax > 0 &&
            typeof linkedPo.laborTotalNet === 'number' &&
            linkedPo.laborTotalNet > 0
          ? Math.round(
              (linkedPo.laborTncnTax /
                (linkedPo.laborTotalNet + linkedPo.laborTncnTax)) *
                100
            )
          : resolveLaborTncnRateForPo(linkedPo)
      )
    : 0;

  const laborLockedBreakdown = useMemo(
    () =>
      calculateLockedPoTaxBreakdown({
        baseAmount: displayedActualAmount,
        partnerType: 'LABOR',
        vatRatePercent: 0,
        tncnRatePercent: laborTncnRate,
      }),
    [displayedActualAmount, laborTncnRate]
  );

  const displayedLaborGross = useMemo(() => {
    if (!isLaborContract) return contractTotalAmount;
    if (
      typeof paymentRequest.laborGrossAmount === 'number' &&
      paymentRequest.laborGrossAmount > 0 &&
      !editMode
    ) {
      return paymentRequest.laborGrossAmount;
    }
    if (editMode || showMultiInstallmentTable) {
      return laborLockedBreakdown.grandTotal;
    }
    return laborLockedBreakdown.grandTotal || contractTotalAmount;
  }, [
    isLaborContract,
    paymentRequest.laborGrossAmount,
    contractTotalAmount,
    editMode,
    showMultiInstallmentTable,
    laborLockedBreakdown.grandTotal,
  ]);

  const displayedLaborTncn = useMemo(() => {
    if (!isLaborContract) return 0;
    if (
      typeof paymentRequest.laborTncnTaxAmount === 'number' &&
      paymentRequest.laborTncnTaxAmount >= 0 &&
      !editMode &&
      !isPaid
    ) {
      return paymentRequest.laborTncnTaxAmount;
    }
    if (editMode || showMultiInstallmentTable) {
      return laborLockedBreakdown.tncnAmount;
    }
    return Math.max(0, displayedLaborGross - displayedActualAmount);
  }, [
    isLaborContract,
    paymentRequest.laborTncnTaxAmount,
    editMode,
    isPaid,
    showMultiInstallmentTable,
    laborLockedBreakdown.tncnAmount,
    displayedLaborGross,
    displayedActualAmount,
  ]);

  const remainingUnpaidAfterThis = useMemo(() => {
    if (showFinalSettlementTable && !editMode && !isPaid) {
      return 0;
    }
    const currentEquivGross = isLaborContract
      ? displayedLaborGross
      : displayedActualAmount;
    return Math.max(
      0,
      settlementBreakdown.totalFinalSettlement -
        settlementBreakdown.priorPaidTotal -
        currentEquivGross -
        settlementBreakdown.warrantyRetentionAmount
    );
  }, [
    showFinalSettlementTable,
    editMode,
    isPaid,
    isLaborContract,
    displayedLaborGross,
    displayedActualAmount,
    settlementBreakdown.totalFinalSettlement,
    settlementBreakdown.priorPaidTotal,
    settlementBreakdown.warrantyRetentionAmount,
  ]);

  const standaloneRemainingSummary = useMemo(
    () => (linkedPo ? computePoDnttRemainingSummary(project, linkedPo) : null),
    [linkedPo, project]
  );
  const amountInWords = useMemo(
    () =>
      `${numberToVietnameseWords(displayedActualAmount)}${
        isLaborContract || showMultiInstallmentTable ? './.' : '.'
      }`,
    [displayedActualAmount, isLaborContract, showMultiInstallmentTable]
  );

  const handleSaveFinalSettlement = async () => {
    if (!canEditFinalSettlement) return;
    const cleanAmt = Math.max(0, Math.round(Number(settlementInputAmount) || 0));
    const cleanNote =
      settlementInputNote.trim() ||
      (cleanAmt !== settlementBreakdown.baseContractAmount
        ? 'Căn cứ Biên bản nghiệm thu khối lượng thực tế'
        : '');
    const preview = computeFinalSettlementDnttBreakdown(
      project,
      linkedPo,
      paymentRequest,
      {
        actualBaseAcceptanceAmount: cleanAmt,
        volumeAdjustmentNote: cleanNote,
      }
    );
    const previousSettlementAmount =
      typeof rootPo?.finalSettlementAmount === 'number'
        ? rootPo.finalSettlementAmount
        : typeof linkedPo?.finalSettlementAmount === 'number'
        ? linkedPo.finalSettlementAmount
        : undefined;
    const currentInstallmentPaidOrRequested = Math.max(
      0,
      Math.round(
        paymentRequest.status === 'PAID'
          ? paymentRequest.actualPaymentAmount || paymentRequest.requestedAmount || 0
          : paymentRequest.requestedAmount || paymentRequest.actualPaymentAmount || 0
      )
    );
    const remainingAfterThisInstallment = Math.max(
      0,
      preview.totalFinalSettlement -
        Math.max(preview.priorPaidTotal, currentInstallmentPaidOrRequested) -
        preview.warrantyRetentionAmount
    );
    const hasFollowUpInstallment = Boolean(
      (siblingPaymentRequests ?? []).some(
        (req) =>
          req.id !== paymentRequest.id &&
          (req.installmentOrder > (paymentRequest.installmentOrder || 1) || req.isAdHocSplit)
      ) || (linkedPo?.installments.length ?? 0) > 1
    );
    const shouldCreateFollowUp = shouldCreateSettlementFollowUpInstallment({
      previousSettlementAmount,
      nextSettlementAmount: cleanAmt,
      contractAmount: preview.baseContractAmount,
      remainingUnpaid: remainingAfterThisInstallment,
      hasFollowUpInstallment,
    });
    const coveringPo =
      shouldCreateFollowUp && linkedPo
        ? findSettlementRemainderCoveredByOtherPo(project, linkedPo, remainingAfterThisInstallment)
        : undefined;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const settlementUpdates = buildFinalSettlementSaveUpdates({
      paymentRequest,
      finalSettlementAmount: cleanAmt,
      finalSettlementNote: cleanNote,
      totalFinalSettlement: preview.totalFinalSettlement,
      thisTimePayment: preview.thisTimePayment,
    });

    if (shouldCreateFollowUp && isFirstInstallmentView && dnttSheetRef.current) {
      try {
        const archiveName = `${buildPaymentRequestPdfFilename(paymentRequest)}.pdf`;
        const archiveFile = await generateClientDocumentPdfFile([dnttSheetRef.current], {
          format: 'a4',
          orientation: 'portrait',
          fileName: archiveName,
        });
        const uploadRes = await uploadFileToNikkohStorage(
          archiveFile,
          'settlement-sheets',
          project.id
        );
        if (uploadRes.ok && uploadRes.publicUrl) {
          settlementUpdates.archivedPdfUrl = uploadRes.publicUrl;
          settlementUpdates.archivedPdfName = uploadRes.fileName || archiveName;
          settlementUpdates.archivedAt = new Date().toISOString();
        }
      } catch {
        // Settlement save still proceeds if the archive PDF cannot be generated.
      }
    }

    const res = await onSaveDetails(paymentRequest.id, settlementUpdates);
    if (!res.ok) {
      setSaving(false);
      setErrorMsg(res.error || 'Không thể lưu giá trị nghiệm thu quyết toán.');
      return;
    }

    let followUpMsg = '';
    if (shouldCreateFollowUp && coveringPo) {
      followUpMsg = ` Phần còn lại ${formatVND(
        remainingAfterThisInstallment
      )} đã nằm trên PO ${coveringPo.poNumber}, nên không lập thêm ĐNTT đợt 2.`;
    } else if (
      shouldCreateFollowUp &&
      onCreateAdHocPaymentRequest &&
      linkedPo &&
      remainingAfterThisInstallment > 0
    ) {
      const nextSeq = Math.max(
        2,
        standaloneRemainingSummary?.nextSequenceNumber ||
          (linkedPo.installments.length || 1) + 1
      );
      const created = await onCreateAdHocPaymentRequest(linkedPo.id, {
        label: `Đợt ${nextSeq} - Quyết toán`,
        amount: remainingAfterThisInstallment,
        reason: `Thanh toán phần còn lại theo giá trị quyết toán ${formatVND(cleanAmt)}`,
        requestDate: todayIso,
        appendWithoutAbsorbingDrafts: true,
      });
      if (!created.ok) {
        setSaving(false);
        setSettlementDirty(false);
        setErrorMsg(
          created.error ||
            'Đã lưu quyết toán nhưng chưa lập được ĐNTT đợt 2 cho phần còn phải thanh toán.'
        );
        return;
      }
      if (created.paymentRequest && onSelectSiblingRequest) {
        onSelectSiblingRequest(created.paymentRequest.id);
      }
      followUpMsg = ` Đã lập ${created.paymentRequest?.installmentLabel || 'ĐNTT đợt 2'} cho phần còn phải thanh toán ${formatVND(
        remainingAfterThisInstallment
      )}.`;
    }

    setSaving(false);
    setSettlementDirty(false);
    setSuccessMsg(
      `Đã cập nhật giá trị quyết toán ${formatVND(
        cleanAmt
      )} vào PO.${settlementUpdates.archivedPdfUrl ? ' Đã lưu bản ĐNTT đợt 1.' : ''}${followUpMsg}`
    );
  };

  const handleResetFinalSettlement = async () => {
    if (!canEditFinalSettlement) return;
    const preview = computeFinalSettlementDnttBreakdown(
      project,
      linkedPo,
      paymentRequest,
      {
        actualBaseAcceptanceAmount: null,
        volumeAdjustmentNote: '',
      }
    );
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await onSaveDetails(
      paymentRequest.id,
      buildFinalSettlementSaveUpdates({
        paymentRequest,
        finalSettlementAmount: null,
        finalSettlementNote: '',
        totalFinalSettlement: preview.totalFinalSettlement,
        thisTimePayment: preview.thisTimePayment,
      })
    );
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể đặt lại giá trị theo HĐ gốc.');
      return;
    }
    setSettlementInputAmount(preview.baseContractAmount);
    setSettlementInputNote('');
    setSettlementDirty(false);
    setSuccessMsg('Đã đặt lại giá trị quyết toán về đúng Hợp đồng gốc. Số của ĐNTT đợt 1 giữ nguyên.');
  };

  const acctRemainderPreview = useMemo(() => {
    const reqAmt = Math.max(0, Math.round(paymentRequest.requestedAmount));
    const payAmt = Math.max(0, Math.round(acctPayAmount || 0));
    return reqAmt > payAmt ? reqAmt - payAmt : 0;
  }, [paymentRequest.requestedAmount, acctPayAmount]);

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    saveDnttCustomLabels(paymentRequest.id, dnttLabels);
    flushAndSaveDnttFreeEdits();
    const res = await onSaveDetails(paymentRequest.id, {
      projectTitleHeader,
      basisType,
      contractNumber,
      contractDate,
      partnerName,
      contractTotalAmount,
      installmentPercent,
      requestedAmount,
      actualPaymentAmount,
      note,
      bankAccountNumber,
      beneficiaryName,
      bankName,
      requestDate,
      ...(isPaid ? { paidDate, voucherNumber } : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể lưu thay đổi phiếu ĐNTT.');
      return;
    }
    setEditMode(false);
    setInlineDirty(false);
    setSuccessMsg('Đã lưu điều chỉnh Đề nghị thanh toán và đồng bộ bảng KT-02.');
  };

  const handleComplete = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    saveDnttCustomLabels(paymentRequest.id, dnttLabels);
    flushAndSaveDnttFreeEdits();
    if (editMode || inlineDirty) {
      const saveRes = await onSaveDetails(paymentRequest.id, {
        projectTitleHeader,
        basisType,
        contractNumber,
        contractDate,
        partnerName,
        contractTotalAmount,
        installmentPercent,
        requestedAmount,
        actualPaymentAmount,
        note,
        bankAccountNumber,
        beneficiaryName,
        bankName,
        requestDate,
      });
      if (!saveRes.ok) {
        setSaving(false);
        setErrorMsg(saveRes.error || 'Không thể lưu phiếu ĐNTT trước khi Hoàn thành.');
        return;
      }
      setEditMode(false);
      setInlineDirty(false);
    }
    const doneRes = await onCompleteRequest(paymentRequest.id);
    setSaving(false);
    if (!doneRes.ok) {
      setErrorMsg(doneRes.error || 'Không thể xác nhận Hoàn thành ĐNTT.');
      return;
    }
    setSuccessMsg(
      'Đã ký lập phiếu & gửi Đề nghị thanh toán (ĐNTT) thành công!'
    );
  };

  const handleUploadBankReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingReceipt(true);
    setErrorMsg(null);
    const up = await uploadFileToNikkohStorage(file, 'expenses', project.id);
    setUploadingReceipt(false);
    if (!up.ok || !up.publicUrl) {
      setErrorMsg(up.error || 'Không thể tải ảnh biên lai chuyển khoản lên hệ thống.');
      return;
    }
    setAcctReceiptUrl(up.publicUrl);
    setAcctReceiptName(up.fileName || file.name);
  };

  const handleConfirmAccountantPaid = async (override?: {
    paidDate: string;
    voucherNumber: string;
  }) => {
    const finalDate = override?.paidDate || acctPayDate || todayIso;
    const finalVoucher = (
      override?.voucherNumber !== undefined ? override.voucherNumber : acctVoucherNo
    ).trim();
    const combinedAdjNote = composeAdjustmentNoteWithReceipt(acctAdjNote, acctReceiptUrl);
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    const res = await onConfirmPaid(paymentRequest.id, {
      paidAmount: canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount,
      paidDate: finalDate,
      voucherNumber: finalVoucher,
      adjustmentNote: combinedAdjNote,
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể xác nhận đã thanh toán ĐNTT.');
      return;
    }
    setAcctVoucherNo(finalVoucher);
    setShowPayConfirmModal(false);
    if (res.remainderPaymentRequest) {
      setCreatedRemainderReq(res.remainderPaymentRequest);
      setSuccessMsg(
        `Đã xác nhận thanh toán ${formatVND(
          canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount
        )}${finalVoucher ? ` (Mã GD: ${finalVoucher})` : ''}. Hệ thống đã tự động tách dòng phần còn lại (${formatVND(
          res.remainderPaymentRequest.requestedAmount
        )}) trên PO & đồng bộ KT-02.`
      );
    } else {
      setSuccessMsg(
        `Đã xác nhận thanh toán hoàn tất ${formatVND(
          canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount
        )}${finalVoucher ? ` (Mã GD: ${finalVoucher})` : ''} và đồng bộ sang Form KT-02.`
      );
    }
  };

  const modalContent = (
    <div
      data-testid="payment-request-pdf-modal"
      role={embedded ? undefined : 'dialog'}
      aria-modal={embedded ? undefined : true}
      aria-label={embedded ? undefined : `Đề nghị thanh toán ${paymentRequest.requestNumber}`}
      onMouseDown={
        embedded
          ? undefined
          : (e) => {
              if (e.target === e.currentTarget) onClose();
            }
      }
      className={
        embedded
          ? 'w-full print:static print:p-0 print:bg-white print:block print:overflow-visible'
          : 'fixed inset-0 z-[90] bg-slate-900/65 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block print:overflow-visible'
      }
    >
      <style media="print">{`@page { size: A4 portrait; margin: 12mm 14mm; }`}</style>

      <div
        onMouseDown={embedded ? undefined : (e) => e.stopPropagation()}
        className={
          embedded
            ? 'bg-white w-full flex flex-col print:block'
            : 'bg-white rounded-xl w-full max-w-4xl max-h-[95vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet'
        }
      >
        {/* Embedded compact light sub-toolbar */}
        {embedded && (
          <div className="no-print px-4 sm:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-bold text-slate-900">
                Phiếu Đề nghị Thanh toán (ĐNTT) — {paymentRequest.installmentLabel}
              </span>
              <span className="font-mono-tabular text-[11px] text-slate-600">
                Mã: {paymentRequest.requestNumber}
              </span>
              {isPaid && (
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                  {dnttDisbursementLabel}
                </span>
              )}
              {isUnsavedDraft && (
                <span className="text-[11px] text-amber-700 font-medium">
                  · Xem trước trực tiếp từ Tab ① PO (chưa lưu)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {canFreeEditDntt && (
                <>
                  <button
                    type="button"
                    data-testid="dntt-free-edit-toggle-btn"
                    onClick={() => {
                      if (freeEditActive) flushAndSaveDnttFreeEdits();
                      setFreeEditActive((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer border whitespace-nowrap ${
                      freeEditActive
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-blue-700 border-blue-300 hover:bg-blue-50'
                    }`}
                  >
                    <span>{freeEditActive ? 'Đang sửa' : 'Sửa'}</span>
                  </button>
                  {freeEditCount > 0 && (
                    <button
                      type="button"
                      onClick={handleResetDnttFreeEdits}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      <span>↩ Gốc</span>
                    </button>
                  )}
                </>
              )}
              {canMutateDntt && !isUnsavedDraft && (
                <button
                  type="button"
                  data-testid="dntt-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-xs disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu...' : '💾 Lưu'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handlePrintCleanPdf}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In PDF</span>
              </button>
            </div>
          </div>
        )}

        {/* 2-Tier Responsive Header — Pinned Top-Right Đóng (X) (.no-print) */}
        {!embedded && (
        <div className="no-print bg-slate-900 text-white shrink-0 border-b border-slate-800">
          {/* Tier 1: Title + Status Badge + Pinned Close (X) */}
          <div className="px-3 sm:px-5 pt-3 pb-2 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-xs sm:text-sm font-bold truncate">
                  Đề nghị Thanh toán (ĐNTT) — {paymentRequest.installmentLabel}
                </span>
                <span
                  data-testid="dntt-status-badge"
                  className={`px-2 py-0.5 rounded text-[10px] sm:text-[11px] font-semibold shrink-0 ${
                    isPaid
                      ? 'bg-emerald-700 text-white'
                      : postEditedSet.size > 0
                      ? 'bg-amber-400 text-slate-950'
                      : isDirectorApproved || paymentRequest.status === 'APPROVED_WAITING_PAYMENT'
                      ? 'bg-rose-600 text-white'
                      : paymentRequest.status === 'COMPLETED'
                      ? 'bg-sky-700 text-white'
                      : 'bg-slate-700 text-yellow-200'
                  }`}
                >
                  {isPaid
                    ? `${dnttDisbursementLabel} (${formatVND(paymentRequest.actualPaymentAmount)})`
                    : postEditedSet.size > 0
                    ? `Đã sửa (${postEditedSet.size})`
                    : isOverPoLimitWaitingDirector
                    ? '⚠️ Vượt hạn mức PO · Chờ Giám đốc duyệt bổ sung'
                    : isPurchasingSubmitted && poApprovedForDntt
                    ? '✓ Trong hạn mức PO · Chờ Kế toán chi thẳng'
                    : 'Bản nháp'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                PO: {paymentRequest.poNumberDisplay} · Mã ĐNTT: {paymentRequest.requestNumber} · Khổ A4 Đứng
              </p>
            </div>

            <button
              type="button"
              data-testid="dntt-close-btn"
              onClick={onClose}
              aria-label="Đóng hộp thoại xem trước ĐNTT"
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-slate-800 border border-slate-700 text-slate-100 hover:bg-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Đóng</span>
            </button>
          </div>

          {/* Tier 2: 3-in-1 Document Switcher + Action Buttons */}
          <div className="px-3 sm:px-5 pb-2.5 pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Chuyển đổi bộ chứng từ 3 trong 1">
              {onOpenPo && (
                <button
                  type="button"
                  role="tab"
                  aria-selected="false"
                  onClick={onOpenPo}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  ① Đơn đặt hàng (PO)
                </button>
              )}
              {onOpenContract && (
                <button
                  type="button"
                  role="tab"
                  aria-selected="false"
                  onClick={onOpenContract}
                  className="px-2 sm:px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  ② {isLaborContract ? 'HĐGKTG' : 'HĐTC'}
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected="true"
                className="px-2 sm:px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-bold"
              >
                ③ Phiếu ĐNTT
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {canFreeEditDntt && (
                <>
                  <button
                    type="button"
                    data-testid="dntt-free-edit-toggle-btn"
                    onClick={() => {
                      if (freeEditActive) flushAndSaveDnttFreeEdits();
                      setFreeEditActive((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer border whitespace-nowrap ${
                      freeEditActive
                        ? 'bg-blue-500 text-white border-blue-400'
                        : 'bg-slate-800 text-sky-200 border-slate-600 hover:bg-slate-700'
                    }`}
                  >
                    <span>{freeEditActive ? 'Đang sửa' : 'Sửa'}</span>
                  </button>
                  {freeEditCount > 0 && (
                    <button
                      type="button"
                      onClick={handleResetDnttFreeEdits}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      <span>↩ Gốc</span>
                    </button>
                  )}
                </>
              )}
              {canMutateDntt && !isUnsavedDraft && (
                <button
                  type="button"
                  data-testid="dntt-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu...' : '💾 Lưu thay đổi'}</span>
                </button>
              )}

              {canSubmitDntt && (
                <button
                  type="button"
                  data-testid="dntt-complete-btn"
                  disabled={saving}
                  onClick={() => void handleComplete()}
                  className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>✓ Purchasing Ký &amp; Gửi Kế toán</span>
                </button>
              )}

              <button
                type="button"
                data-testid="dntt-export-pdf-btn"
                disabled={!canExportPdf}
                onClick={handlePrintCleanPdf}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  canExportPdf
                    ? 'bg-sky-600 hover:bg-sky-700 text-white cursor-pointer'
                    : 'bg-slate-700 text-slate-300 cursor-not-allowed opacity-80'
                }`}
              >
                {canExportPdf ? (
                  <Printer className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                <span>{canExportPdf ? 'Xuất PDF' : 'Hoàn tất để in'}</span>
              </button>
            </div>
          </div>

          {/* Standalone Installment History Strip (when opened directly from KT-02) */}
          {siblingPaymentRequests && siblingPaymentRequests.length > 0 && onSelectSiblingRequest && (
            <div className="px-3 sm:px-5 py-2 bg-slate-800/70 border-t border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-300 font-semibold mr-1">
                  Các đợt ĐNTT ({siblingPaymentRequests.length}):
                </span>
                {siblingPaymentRequests.map((sib) => {
                  const isActive = sib.id === paymentRequest.id;
                  const sibTag =
                    sib.status === 'PAID'
                      ? '✓ Đã TT'
                      : sib.directorApproval || sib.status === 'APPROVED_WAITING_PAYMENT'
                      ? '✓ APPROVED'
                      : sib.status === 'COMPLETED' || sib.requesterSignature
                      ? '⏳ Chờ GĐ'
                      : 'Nháp';
                  return (
                    <button
                      key={sib.id}
                      type="button"
                      onClick={() => onSelectSiblingRequest(sib.id)}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer border transition-colors ${
                        isActive
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      {sib.installmentLabel} ({sibTag})
                    </button>
                  );
                })}
              </div>
              {onCreateAdHocPaymentRequest &&
                linkedPo &&
                !linkedPo.isPaidFromAdvance &&
                standaloneRemainingSummary &&
                standaloneRemainingSummary.availableAmount > 0 &&
                (currentUser.role === 'SUPER_ADMIN' ||
                  currentUser.role === 'ACCOUNTANT' ||
                  currentUser.role === 'PURCHASING') && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      const nextSeq = standaloneRemainingSummary.nextSequenceNumber;
                      setSaving(true);
                      setErrorMsg(null);
                      const res = await onCreateAdHocPaymentRequest(linkedPo.id, {
                        label: `Đợt ${nextSeq} - Đột xuất`,
                        amount: standaloneRemainingSummary.availableAmount,
                        reason: `Thanh toán đợt ${nextSeq} phần còn lại`,
                        requestDate: todayIso,
                      });
                      setSaving(false);
                      if (!res.ok) {
                        setErrorMsg(res.error || 'Không thể lập ĐNTT đợt tiếp theo.');
                        return;
                      }
                      if (res.paymentRequest) {
                        onSelectSiblingRequest(res.paymentRequest.id);
                        setSuccessMsg(
                          `Đã tạo phiếu ĐNTT "${res.paymentRequest.installmentLabel}" (${formatVND(
                            res.paymentRequest.requestedAmount
                          )}).`
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>+ Lập ĐNTT đợt tiếp theo / Đột xuất</span>
                  </button>
                )}
            </div>
          )}
        </div>
        )}

        {/* Scrollable Content */}
        <div className="overflow-y-auto flex-1 bg-slate-100/70 p-4 sm:p-6 space-y-4 print:p-0 print:bg-white print:overflow-visible">
          {/* Status / Error / Success Alerts (.no-print) */}
          {errorMsg && (
            <div className="no-print rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {paymentRequest.returnedReason && (
            <div className="no-print rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">
                  Kế toán ({paymentRequest.returnedByName || 'Kế toán'}) yêu cầu chỉnh sửa:
                </span>{' '}
                {paymentRequest.returnedReason}
              </div>
            </div>
          )}

          {showReturnBox && canAccountantApprove && onAccountantReturn && (
            <div className="no-print rounded-lg border border-rose-200 bg-rose-50 p-3 flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Nhập lý do trả lại ĐNTT cho Purchasing chỉnh sửa..."
                className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-slate-900"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAccountantReturn()}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
              >
                Xác nhận trả lại
              </button>
              <button
                type="button"
                onClick={() => setShowReturnBox(false)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
              >
                Hủy
              </button>
            </div>
          )}

          {successMsg && (
            <div className="no-print rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{successMsg}</span>
              </div>
              {createdRemainderReq && onOpenRemainderRequest && (
                <button
                  type="button"
                  onClick={() => onOpenRemainderRequest(createdRemainderReq.id)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  Lập ĐNTT phần còn lại ({formatVND(createdRemainderReq.requestedAmount)})
                </button>
              )}
            </div>
          )}

          {/* Inline Edit Panel (.no-print) */}
          {editMode && (
            <div className="no-print rounded-xl border border-amber-300 bg-white p-4 space-y-3 text-xs shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900">
                  Điều chỉnh nội dung Đề nghị thanh toán (ĐNTT)
                </p>
                <span className="text-[11px] text-slate-500">
                  Vị trí chỉnh sửa sẽ gắn biểu tượng ⚠️ lưu vết &amp; tự động đồng bộ KT-02
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Hạng mục &amp; Dự án (Dòng tiêu đề)
                  </label>
                  <input
                    type="text"
                    value={projectTitleHeader}
                    onChange={(e) => setProjectTitleHeader(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày lập ĐNTT
                  </label>
                  <input
                    type="date"
                    value={requestDate}
                    onChange={(e) => setRequestDate(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số Hợp đồng / PO căn cứ
                  </label>
                  <input
                    type="text"
                    value={contractNumber}
                    onChange={(e) => setContractNumber(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày ký HĐ / PO
                  </label>
                  <input
                    type="date"
                    value={contractDate}
                    onChange={(e) => setContractDate(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Đơn vị / Cá nhân nhận thanh toán
                  </label>
                  <input
                    type="text"
                    value={partnerName}
                    onChange={(e) => setPartnerName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá trị Hợp đồng sau VAT (VNĐ)
                  </label>
                  <CurrencyInput
                    value={sheetContractTotalAmount}
                    onChangeValue={setContractTotalAmount}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tỷ lệ đợt (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={installmentPercent}
                    onChange={(e) => setInstallmentPercent(Number(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Giá trị thanh toán lần này (VNĐ)
                  </label>
                  <CurrencyInput
                    value={actualPaymentAmount}
                    onChangeValue={(v) => {
                      setActualPaymentAmount(v);
                      if (isDraft) setRequestedAmount(v);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số tài khoản (VND)
                  </label>
                  <input
                    type="text"
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Bên thụ hưởng
                  </label>
                  <input
                    type="text"
                    value={beneficiaryName}
                    onChange={(e) => setBeneficiaryName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tại Ngân hàng
                  </label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
                {isPaid && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Ngày thanh toán thực tế
                      </label>
                      <input
                        type="date"
                        value={paidDate}
                        onChange={(e) => setPaidDate(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Số chứng từ / UNC
                      </label>
                      <input
                        type="text"
                        value={voucherNumber}
                        onChange={(e) => setVoucherNumber(e.target.value)}
                        placeholder="VD: UNC-123"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 font-mono-tabular"
                      />
                    </div>
                  </>
                )}
                <div className={isPaid ? 'sm:col-span-1' : 'sm:col-span-3'}>
                  <label className="block font-semibold text-slate-700 mb-1">Ghi chú</label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Điều kiện thanh toán, chứng từ đính kèm..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Khóa Chặng 1 -> Chặng 2: Chưa có PO Giám đốc APPROVED */}
          {!poApprovedForDntt && !isPaid && (
            <div
              data-testid="dntt-po-locked-banner"
              className="no-print rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-950 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-rose-700 shrink-0" />
                <span>
                  🔒 Vui lòng hoàn tất phê duyệt PO (Giám đốc APPROVED) trước khi lập Phiếu ĐNTT
                </span>
              </div>
              {onOpenPo && (
                <button
                  type="button"
                  onClick={onOpenPo}
                  className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                >
                  Mở ① Đơn đặt hàng (PO)
                </button>
              )}
            </div>
          )}

          {/* Cảnh báo Vượt hạn mức PO (Chặn cứng chi cho đến khi Giám đốc duyệt bổ sung) */}
          {isOverPoLimitWaitingDirector && (
            <div
              data-testid="dntt-over-po-limit-gate"
              className="no-print rounded-xl border-2 border-rose-400 bg-rose-50 px-4 py-3 text-xs text-rose-950 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-extrabold text-rose-900">
                    ⚠️ Vượt hạn mức PO (+{formatVND(limitEval.overLimitAmount)}) — Chờ Giám đốc duyệt bổ sung
                  </p>
                  <p className="text-[11px] text-rose-800 tabular-nums">
                    Hạn mức PO đã duyệt: <strong>{formatVND(limitEval.approvedPoLimit)}</strong> · Lũy kế sau đợt này:{' '}
                    <strong>{formatVND(limitEval.cumulativeTotal)}</strong>. Kế toán tạm khóa chi cho đến khi Ban Giám đốc phê duyệt bổ sung.
                  </p>
                </div>
              </div>
              {canDirectorApproveNow && onApproveDnttTier && (
                <button
                  type="button"
                  disabled={saving || sigActionBusy !== null}
                  onClick={async () => {
                    setSigActionBusy('DIRECTOR_APPROVE');
                    setErrorMsg(null);
                    const res = await onApproveDnttTier(paymentRequest.id, 'DIRECTOR');
                    setSigActionBusy(null);
                    if (res && res.ok === false) {
                      setErrorMsg(res.error || 'Không thể phê duyệt vượt hạn mức ĐNTT.');
                    } else {
                      setSuccessMsg('Ban Giám đốc đã phê duyệt vượt hạn mức ĐNTT — Kế toán có thể chi ngay.');
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap shadow-xs"
                >
                  ✅ Chấp thuận vượt hạn mức
                </button>
              )}
            </div>
          )}

          {/* Thông báo Trong hạn mức PO -> Chuyển thẳng Kế toán chi không cần Giám đốc duyệt lại */}
          {poApprovedForDntt &&
            !limitEval.isOverPoLimit &&
            isPurchasingSubmitted &&
            !isPaid && (
              <div
                data-testid="dntt-within-po-limit-banner"
                className="no-print rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    ✓ Trong hạn mức PO đã duyệt ({formatVND(limitEval.approvedPoLimit)}) — Chuyển thẳng Kế toán kiểm tra chứng từ &amp; chi (không cần Giám đốc duyệt lại)
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-emerald-800 tabular-nums">
                  Lũy kế sau đợt này: {formatVND(limitEval.cumulativeTotal)}
                </span>
              </div>
            )}

          {/* Thông báo trạng thái khóa cho Kế toán (chỉ hiện khi chưa gửi hoặc vượt hạn mức chờ GĐ) */}
          {canConfirmPaid && !isPaid && !canConfirmPaidNow && (
            <div
              data-testid="dntt-waiting-director-notice"
              className="no-print rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-950 flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {!poApprovedForDntt
                  ? '🔒 Chờ Giám đốc duyệt PO gốc trước khi thực hiện chi.'
                  : !isPurchasingSubmitted
                  ? '🔒 ĐNTT đang là Bản nháp — Chờ Purchasing bấm Gửi yêu cầu chi sang Kế toán.'
                  : '⚠️ ĐNTT vượt hạn mức PO đã duyệt — Chờ Giám đốc duyệt bổ sung mới được xác nhận chi.'}
              </span>
            </div>
          )}

          {/* Accountant Payment Confirmation & Partial Payment Split Panel (.no-print) */}
          {canConfirmPaidNow && (
            <div
              data-testid="dntt-accountant-payment-panel"
              className="no-print rounded-xl border border-emerald-300 bg-white p-4 space-y-3 text-xs shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span className="font-bold text-slate-900">
                    Kế toán Xác nhận Thanh toán &amp; Điều chỉnh Thực chi (nếu chi theo dòng tiền thực tế)
                  </span>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-600">
                  Đề nghị trên PO: <strong>{formatVND(paymentRequest.requestedAmount)}</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số tiền thực chi lần này (VNĐ) *
                  </label>
                  <CurrencyInput
                    disabled={!canAdjustAmount}
                    maxValue={
                      paymentRequest.requestedAmount > 0
                        ? paymentRequest.requestedAmount
                        : undefined
                    }
                    data-testid="dntt-accountant-paid-amount-input"
                    value={canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount}
                    onChangeValue={setAcctPayAmount}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular font-bold text-slate-900 disabled:bg-slate-100"
                  />
                  <p className="text-[11px] italic text-slate-600 mt-1">
                    Bằng chữ:{' '}
                    <strong>
                      {numberToVietnameseWords(
                        canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount
                      )}
                      .
                    </strong>
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ngày chi tiền *
                  </label>
                  <input
                    type="date"
                    value={acctPayDate}
                    onChange={(e) => setAcctPayDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Số tham chiếu giao dịch ngân hàng (UNC / FT...)
                  </label>
                  <input
                    type="text"
                    data-testid="dntt-bank-ref-input"
                    value={acctVoucherNo}
                    onChange={(e) => setAcctVoucherNo(e.target.value)}
                    placeholder="VD: FT26356308338020"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ảnh biên lai chuyển khoản (UNC / Bill ngân hàng)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-dashed border-emerald-400 bg-emerald-50/70 hover:bg-emerald-100/70 text-emerald-900 font-semibold cursor-pointer transition-colors">
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {uploadingReceipt
                          ? 'Đang tải ảnh biên lai...'
                          : acctReceiptUrl
                          ? 'Đổi ảnh biên lai'
                          : 'Tải lên ảnh biên lai CK'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        disabled={uploadingReceipt || saving}
                        onChange={(e) => void handleUploadBankReceipt(e)}
                        className="hidden"
                      />
                    </label>
                    {acctReceiptUrl && (
                      <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-emerald-200 bg-white">
                        <ImageIcon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <a
                          href={acctReceiptUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-bold text-blue-700 hover:underline inline-flex items-center gap-1 max-w-[160px] truncate"
                        >
                          <span className="truncate">{acctReceiptName || 'Xem ảnh biên lai'}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setAcctReceiptUrl('');
                            setAcctReceiptName('');
                          }}
                          aria-label="Xóa ảnh biên lai"
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="sm:col-span-1">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ghi chú thực chi (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={acctAdjNote}
                    onChange={(e) => setAcctAdjNote(e.target.value)}
                    placeholder="Ghi chú chi đợt..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={saving || uploadingReceipt}
                    data-testid="dntt-confirm-paid-btn"
                    onClick={() => {
                      setErrorMsg(null);
                      setShowPayConfirmModal(true);
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>💸 Xác nhận đã chi</span>
                  </button>
                </div>
              </div>

              {canAdjustAmount && acctRemainderPreview > 0 && acctPayAmount > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 flex items-start gap-2">
                  <Split className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      Tự động tách phần còn lại: {formatVND(acctRemainderPreview)}
                    </p>
                    <p className="mt-0.5">
                      Khi xác nhận, PO gốc vẫn giữ nguyên số PO; hệ thống tự động chốt đợt này đã chi{' '}
                      <strong>{formatVND(acctPayAmount)}</strong>, đồng thời chèn dòng{' '}
                      <strong>
                        {stripRemainderSuffix(paymentRequest.installmentLabel)} (Bổ sung phần còn lại)
                      </strong>{' '}
                      = <strong>{formatVND(acctRemainderPreview)}</strong> ngay bên dưới và đồng bộ vào KT-02.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {isPaid && (() => {
            const paidReceiptUrl =
              extractBankReceiptUrl(paymentRequest.accountantAdjustmentNote) ||
              extractBankReceiptUrl(paymentRequest.note);
            const cleanPaidAdjNote = stripBankReceiptTag(paymentRequest.accountantAdjustmentNote);
            return (
              <div className="no-print rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    Đã xác nhận thanh toán thực tế{' '}
                    <strong className="font-mono-tabular">
                      {formatVND(paymentRequest.actualPaymentAmount)}
                    </strong>{' '}
                    ngày <strong>{formatDateVN(paymentRequest.paidDate || '')}</strong>
                    {paymentRequest.voucherNumber ? (
                      <>
                        {' · Mã GD ngân hàng: '}
                        <strong className="font-mono-tabular px-1.5 py-0.5 rounded bg-white border border-emerald-300 text-emerald-950">
                          {paymentRequest.voucherNumber}
                        </strong>
                      </>
                    ) : null}
                    {paymentRequest.paidByName ? ` · Người xác nhận: ${paymentRequest.paidByName}` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {paidReceiptUrl && (
                    <a
                      href={paidReceiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold shadow-2xs"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Xem biên lai CK</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {cleanPaidAdjNote && (
                    <span className="text-[11px] italic text-emerald-800">
                      Ghi chú: {cleanPaidAdjNote}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Trường hợp A — Nhập Giá trị Nghiệm thu Quyết toán Thực tế (Không cần Phụ lục HĐ / PO mới) */}
          {canEditFinalSettlement && (
            <div
              data-testid="dntt-final-settlement-panel"
              className="no-print rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3 text-xs shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-indigo-950">
                    Nghiệm thu Quyết toán Thực tế — Tăng / Giảm khối lượng HĐ gốc (Trường hợp A)
                  </p>
                  <p className="text-[11px] text-indigo-800/90 mt-0.5">
                    Khi lưu giá trị quyết toán khác giá trị cũ, PO được cập nhật và ĐNTT đợt 2 được lập cho phần còn phải thanh toán. Phiếu đợt 1 được lưu thành file.
                  </p>
                </div>
                <div className="text-right font-mono-tabular text-[11px] shrink-0">
                  <span className="text-slate-600">HĐ gốc đã ký: </span>
                  <strong className="text-slate-900">
                    {formatVND(settlementBreakdown.baseContractAmount)}
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-4">
                  <label className="block font-semibold text-slate-800 mb-1">
                    Giá trị Nghiệm thu Quyết toán Thực tế (VNĐ)
                  </label>
                  <CurrencyInput
                    data-testid="dntt-final-settlement-amount-input"
                    value={settlementInputAmount}
                    onChangeValue={(val) => {
                      setSettlementInputAmount(val);
                      setSettlementDirty(true);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono-tabular font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="block font-semibold text-slate-800 mb-1">
                    Ghi chú căn cứ nghiệm thu
                  </label>
                  <input
                    type="text"
                    data-testid="dntt-final-settlement-note-input"
                    value={settlementInputNote}
                    onChange={(e) => {
                      setSettlementInputNote(e.target.value);
                      setSettlementDirty(true);
                    }}
                    placeholder="Căn cứ Biên bản nghiệm thu khối lượng thực tế"
                    className="w-full px-3 py-1.5 rounded-lg border border-indigo-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="sm:col-span-3 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="dntt-save-final-settlement-btn"
                    disabled={saving}
                    onClick={() => void handleSaveFinalSettlement()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>Lưu quyết toán</span>
                  </button>
                  {typeof rootPo?.finalSettlementAmount === 'number' && (
                    <button
                      type="button"
                      data-testid="dntt-reset-final-settlement-btn"
                      disabled={saving}
                      onClick={() => void handleResetFinalSettlement()}
                      title="Đặt lại về đúng giá trị Hợp đồng gốc"
                      className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 border-t border-indigo-200/80 text-[11px] font-mono-tabular">
                <span>
                  <span className="font-sans text-slate-600">Chênh lệch KL: </span>
                  <strong
                    className={
                      settlementBreakdown.volumeAdjustmentDelta > 0
                        ? 'text-amber-800'
                        : settlementBreakdown.volumeAdjustmentDelta < 0
                        ? 'text-sky-800'
                        : 'text-slate-600'
                    }
                  >
                    {formatSignedNumberPlain(settlementBreakdown.volumeAdjustmentDelta)} VND
                  </strong>
                </span>
                {settlementBreakdown.hasAddendums && (
                  <span>
                    <span className="font-sans text-slate-600">
                      Phụ lục HĐ ({settlementBreakdown.addendums.length}):{' '}
                    </span>
                    <strong className="text-indigo-900">
                      +{formatNumberPlain(settlementBreakdown.addendumTotal)} VND
                    </strong>
                  </span>
                )}
                <span>
                  <span className="font-sans text-slate-600">Tổng quyết toán: </span>
                  <strong className="text-slate-950">
                    {formatNumberPlain(settlementBreakdown.totalFinalSettlement)} VND
                  </strong>
                </span>
                <span>
                  <span className="font-sans text-slate-600">Đã chi trước: </span>
                  <strong className="text-emerald-700">
                    -{formatNumberPlain(settlementBreakdown.priorPaidTotal)} VND
                  </strong>
                </span>
                {settlementBreakdown.warrantyRetentionAmount > 0 && (
                  <span>
                    <span className="font-sans text-slate-600">
                      Giữ BH ({settlementBreakdown.warrantyRetentionPercent}%):{' '}
                    </span>
                    <strong className="text-amber-800">
                      -{formatNumberPlain(settlementBreakdown.warrantyRetentionAmount)} VND
                    </strong>
                  </span>
                )}
                <span>
                  <span className="font-sans text-slate-600">Thực trả đợt này: </span>
                  <strong className="text-indigo-950">
                    {formatNumberPlain(settlementBreakdown.thisTimePayment)} VND
                  </strong>
                </span>
                {isPaid && settlementBreakdown.remainingUnpaidAfterThis > 0 && (
                  <span>
                    <span className="font-sans text-slate-600">Còn lại chưa chi: </span>
                    <strong className="text-amber-800">
                      {formatNumberPlain(settlementBreakdown.remainingUnpaidAfterThis)} VND
                    </strong>
                  </span>
                )}
              </div>
              {paymentRequest.archivedPdfUrl && (
                <a
                  href={paymentRequest.archivedPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="dntt-archived-pdf-link"
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-800 hover:underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>
                    Bản lưu ĐNTT đợt 1
                    {paymentRequest.archivedPdfName ? ` (${paymentRequest.archivedPdfName})` : ''}
                  </span>
                </a>
              )}
            </div>
          )}

          {/* PRINTABLE A4 PORTRAIT SHEET (Bám sát 100% mẫu ĐNTT Thầu phụ.pdf — Times New Roman 12pt / 1.45, xóa sạch nền vàng khi in) */}
          {/* 4-Step Sequential Electronic Approval Strip for ĐNTT */}
          {!isUnsavedDraft && (
            <div
              data-testid="dntt-approval-strip"
              className="no-print mb-3 bg-white border border-slate-200 rounded-xl p-3 shadow-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-bold text-slate-800 inline-flex items-center gap-1 mr-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                    Tình trạng hồ sơ:
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      isPurchasingSubmitted
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {isPurchasingSubmitted ? 'Đang lập ĐNTT ✓' : 'Đang lập ĐNTT'}
                  </span>
                  <span className="text-slate-400">→</span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold ${
                      isDirectorApproved || isPaid
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : isPurchasingSubmitted
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-slate-100 text-slate-500 border border-slate-200'
                    }`}
                  >
                    {isDirectorApproved || isPaid ? 'Chờ duyệt ✓' : 'Chờ duyệt'}
                  </span>
                  <span className="text-slate-400">→</span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      isPaid
                        ? 'bg-emerald-600 text-white'
                        : isDirectorApproved
                        ? 'bg-blue-50 text-blue-800 border border-blue-200'
                        : 'bg-slate-100 text-slate-500 border border-slate-200'
                    }`}
                  >
                    {dnttDisbursementLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canSubmitDntt && (
                    <button
                      type="button"
                      data-testid="dntt-strip-submit-btn"
                      disabled={saving}
                      onClick={() => void handleComplete()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>✓ Purchasing Ký &amp; Gửi Kế toán</span>
                    </button>
                  )}

                  {canAccountantSignNow && (
                    <button
                      type="button"
                      data-testid="dntt-approve-accountant-btn"
                      disabled={saving}
                      onClick={async () => {
                        if (!onApproveDnttTier) return;
                        setSaving(true);
                        setErrorMsg(null);
                        setSuccessMsg(null);
                        const res = await onApproveDnttTier(paymentRequest.id, 'ACCOUNTANT');
                        setSaving(false);
                        if (!res.ok) {
                          setErrorMsg(res.error || 'Không thể ký xác nhận ĐNTT.');
                        } else {
                          setSuccessMsg(
                            'Kế toán đã ký xác nhận cột PHÒNG KẾ TOÁN — Đã đủ chữ ký trình Giám đốc duyệt (APPROVED).'
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>✓ Kế toán Ký duyệt ĐNTT</span>
                    </button>
                  )}

                  {canDirectorApproveNow && (
                    <button
                      type="button"
                      data-testid="dntt-approve-director-btn"
                      disabled={saving}
                      onClick={async () => {
                        if (!onApproveDnttTier) return;
                        setSaving(true);
                        setErrorMsg(null);
                        setSuccessMsg(null);
                        const res = await onApproveDnttTier(paymentRequest.id, 'DIRECTOR');
                        setSaving(false);
                        if (!res.ok) {
                          setErrorMsg(res.error || 'Không thể phê duyệt ĐNTT.');
                        } else {
                          setSuccessMsg(
                            isPaid
                              ? 'Giám đốc đã ký duyệt & đóng con dấu đỏ APPROVED bổ sung (giữ nguyên trạng thái ĐÃ THANH TOÁN).'
                              : 'Giám đốc đã phê duyệt & đóng con dấu đỏ APPROVED — đã mở khóa nút Xác nhận Đã Thanh Toán cho Kế toán.'
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>✓ Giám đốc Duyệt ĐNTT (APPROVED)</span>
                    </button>
                  )}

                  {isDirectorWaitingPriorSignatures && (
                    <span
                      data-testid="dntt-director-waiting-prior-badge"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-950 text-[11px] font-bold"
                    >
                      {!isPurchasingSubmitted
                        ? '⏳ ĐNTT đang là Bản nháp — Chờ Purchasing ký & gửi Kế toán duyệt'
                        : '⏳ Chờ Kế toán ký duyệt ĐNTT trước khi trình Giám đốc (APPROVED)'}
                    </span>
                  )}
                </div>
              </div>

            </div>
          )}

          <div className="overflow-x-auto print:overflow-visible">
            <style>{`
              @media screen {
                .nikkoh-fe-leaf {
                  outline: 1px dashed rgba(37, 99, 235, 0.45);
                  outline-offset: 2px;
                  border-radius: 3px;
                  cursor: text;
                }
                .nikkoh-fe-leaf:hover {
                  background-color: rgba(219, 234, 254, 0.45);
                }
                .nikkoh-fe-leaf:focus {
                  outline: 2px solid #2563eb;
                  background-color: rgba(239, 246, 255, 0.85);
                }
              }
              @media print {
                .nikkoh-fe-leaf { outline: none !important; background: transparent !important; }
              }
            `}</style>
            <div
              ref={dnttSheetRef}
              data-testid="dntt-pdf-sheet"
              className="nikkoh-contract-doc min-w-[660px] print:min-w-0 bg-white border border-slate-300 shadow-sm p-6 sm:p-10 text-slate-950 print:border-none print:shadow-none print:p-0"
            >
              {/* Optional subtle company logo header matching Nikkoh */}
              <div className="flex items-center justify-between gap-4 border-b border-slate-300 pb-2.5 mb-5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <NikkohLogo variant="dark" size="xs" customLogoUrl={companyLogoUrl} />
                  <div className="text-[11px] leading-tight min-w-0">
                    <p className="font-extrabold text-slate-900 uppercase">
                      {COMPANY_LEGAL_NAME}
                    </p>
                    <p className="text-slate-600">
                      Tầng 1, Tòa nhà Newtech, Số 125 Hoàng Văn Thái, Phường Phương Liệt, Hà Nội
                    </p>
                    <p className="text-slate-600">
                      MST: 0107745076 · ĐT: 0936056339 · Email: nikkohvn@gmail.com
                    </p>
                  </div>
                </div>
                <div className="text-right text-[11px] text-slate-600 shrink-0">
                  <p className="font-mono-tabular font-semibold text-slate-800 whitespace-nowrap">
                    Mã phiếu: {paymentRequest.requestNumber}
                  </p>
                  <p className="font-mono-tabular whitespace-nowrap">
                    PO: {paymentRequest.poNumberDisplay}
                  </p>
                </div>
              </div>
              {linkedPo && (
                <p
                  data-testid="dntt-bank-transfer-memo"
                  className="mb-4 text-[11px] font-mono-tabular font-bold text-sky-900"
                >
                  Nội dung CK:{' '}
                  {buildBankTransferMemo({
                    poBankCode: resolvePoBankCode(linkedPo, project.code),
                    installmentOrder: paymentRequest.installmentOrder || 1,
                    partnerName: paymentRequest.partnerName,
                  })}
                </p>
              )}

            {/* Title + Red ĐÃ THANH TOÁN Stamp when paid (Freely Editable) */}
            <div className="relative text-center mb-5">
              {canMutateDntt && !isUnsavedDraft ? (
                <>
                  <input
                    type="text"
                    value={dnttLabels.titleEn}
                    onChange={(e) => {
                      setDnttLabels((prev) => ({ ...prev, titleEn: e.target.value }));
                      setInlineDirty(true);
                    }}
                    className="w-full text-center text-[18px] font-bold tracking-wide uppercase bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                  />
                  <input
                    type="text"
                    value={dnttLabels.titleVi}
                    onChange={(e) => {
                      setDnttLabels((prev) => ({ ...prev, titleVi: e.target.value }));
                      setInlineDirty(true);
                    }}
                    className="w-full text-center text-[16px] font-bold uppercase mt-0.5 bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                  />
                </>
              ) : (
                <>
                  <h2 className="text-[18px] font-bold tracking-wide uppercase">
                    {dnttLabels.titleEn}
                  </h2>
                  <h3 className="text-[16px] font-bold uppercase mt-0.5">
                    {dnttLabels.titleVi}
                  </h3>
                </>
              )}
              {isPaid && (
                <div className="mt-2 sm:mt-0 sm:absolute sm:right-0 sm:top-1/2 sm:-translate-y-1/2 inline-flex items-start gap-1">
                  <PaidRedStamp
                    paidDate={paymentRequest.paidDate}
                    voucherNumber={paymentRequest.voucherNumber}
                    size="lg"
                  />
                  {renderFieldPin(['paidDate', 'voucherNumber'], 'Thông tin đã thanh toán', 'dntt-audit-pin-paidStamp')}
                </div>
              )}
            </div>

            {/* Project / WorkScope Header Banner (Freely Editable) */}
            <div className="text-center mb-5">
              <span
                className={`inline-flex items-start justify-center w-full font-bold text-[14px] ${fieldHighlight(
                  'projectTitleHeader',
                  true
                )}`}
              >
                {canMutateDntt && !isUnsavedDraft ? (
                  <AutoGrowTextarea
                    value={projectTitleHeader}
                    onChange={(val) => {
                      setProjectTitleHeader(val);
                      setInlineDirty(true);
                    }}
                    className="w-full text-center font-bold text-[14px] bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1.5 py-0.5 print:border-0 print:p-0"
                    printClassName="w-full text-center font-bold text-[14px]"
                  />
                ) : (
                  <span className="whitespace-pre-wrap break-words">{projectTitleHeader}</span>
                )}
                {renderFieldPin('projectTitleHeader', 'Hạng mục & Dự án', 'dntt-audit-pin-projectTitleHeader')}
              </span>
            </div>

            {/* Contract / Partner Basis (Freely Editable Inline) */}
            <div className="space-y-1.5 mb-5">
              <div className="flex flex-wrap items-start gap-1">
                <span className={`inline-flex flex-wrap items-start gap-x-1.5 gap-y-0.5 w-full ${fieldHighlight('contractNumber', true)}`}>
                  <span className="shrink-0 pt-0.5">
                    {isLaborContract
                      ? 'Căn cứ vào Hợp đồng giao khoán số:'
                      : basisType === 'CONTRACT'
                      ? 'Căn cứ vào Hợp đồng:'
                      : 'Căn cứ vào Đơn đặt hàng (PO):'}
                  </span>
                  {canMutateDntt && !isUnsavedDraft ? (
                    <>
                      <AutoGrowTextarea
                        value={contractNumber}
                        onChange={(val) => {
                          setContractNumber(val);
                          setInlineDirty(true);
                        }}
                        className="flex-1 min-w-[220px] font-bold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                        printClassName="font-bold"
                      />
                      <span className="inline-flex items-center gap-1 shrink-0 pt-0.5">
                        <span>— Ký ngày:</span>
                        <input
                          type="date"
                          value={contractDate}
                          onChange={(e) => {
                            setContractDate(e.target.value);
                            setInlineDirty(true);
                          }}
                          className="no-print font-bold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5"
                        />
                        <strong className="hidden print:inline">{formatDateVN(contractDate)}</strong>
                      </span>
                    </>
                  ) : (
                    <span className="whitespace-pre-wrap break-words">
                      <strong className="whitespace-pre-wrap break-words">{contractNumber}</strong> — Ký ngày:{' '}
                      <strong>{formatDateVN(contractDate)}</strong>
                    </span>
                  )}
                  {renderFieldPin(['contractNumber', 'contractDate'], 'Số Hợp đồng / PO căn cứ', 'dntt-audit-pin-contractNumber')}
                </span>
              </div>
              <div className="flex flex-wrap items-start gap-1">
                <span className={`inline-flex flex-wrap items-start gap-x-1.5 gap-y-0.5 w-full ${fieldHighlight('partnerName', true)}`}>
                  <span className="shrink-0 pt-0.5">
                    Đề nghị công ty thanh toán cho:{isLaborContract ? ' Ông/Bà' : ''}
                  </span>
                  {canMutateDntt && !isUnsavedDraft ? (
                    <AutoGrowTextarea
                      value={partnerName}
                      onChange={(val) => {
                        setPartnerName(val);
                        setInlineDirty(true);
                      }}
                      className="flex-1 min-w-[240px] w-full font-bold uppercase bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                      printClassName="font-bold uppercase"
                    />
                  ) : (
                    <strong className="uppercase whitespace-pre-wrap break-words">{partnerName}</strong>
                  )}
                  {renderFieldPin('partnerName', 'Đơn vị / Cá nhân nhận thanh toán', 'dntt-audit-pin-partnerName')}
                </span>
              </div>
              <div>
                {canMutateDntt && !isUnsavedDraft ? (
                  <AutoGrowTextarea
                    value={dnttLabels.subtitleNote}
                    onChange={(val) => {
                      setDnttLabels((prev) => ({ ...prev, subtitleNote: val }));
                      setInlineDirty(true);
                    }}
                    className="w-full text-slate-700 bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                    printClassName="text-slate-700"
                  />
                ) : (
                  <p className="text-slate-700 whitespace-pre-wrap break-words">{dnttLabels.subtitleNote}</p>
                )}
              </div>
            </div>

            {/* Payment Value Table */}
            {showMultiInstallmentTable ? (
              <table
                data-testid="dntt-settlement-reconciliation-table"
                className="w-full border-collapse border border-slate-800 text-[12.5px] mb-3"
              >
                <thead>
                  <tr className="bg-slate-100 font-bold text-center">
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[42%]">
                      <div>Nội dung thanh toán / Đối chiếu lũy kế</div>
                      <div className="font-normal text-[11px]">
                        {showFinalSettlementTable
                          ? 'Payment & Final Settlement Reconciliation'
                          : 'Cumulative Payment Reconciliation'}
                      </div>
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right w-[24%]">
                      <div>
                        {isLaborContract
                          ? 'Amount (Net after PIT)'
                          : hasVatOnLinkedPo
                          ? 'Amount (Included VAT)'
                          : 'Amount (VND)'}
                      </div>
                      <div className="font-normal text-[11px]">
                        {isLaborContract
                          ? 'Giá trị thanh toán (Thực nhận sau TNCN)'
                          : hasVatOnLinkedPo
                          ? 'Giá trị thanh toán (Đã gồm VAT)'
                          : 'Giá trị thanh toán (Không VAT)'}
                      </div>
                    </th>
                    <th className="border border-slate-800 px-2 py-2 w-[8%]">Đơn vị</th>
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[26%]">
                      Ghi chú / Chi tiết các đợt
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* 1. Giá trị Hợp đồng gốc đã ký */}
                  <tr data-testid="dntt-settlement-row-base">
                    <td className="border border-slate-800 px-2.5 py-2">
                      <strong>Giá trị Hợp đồng gốc đã ký:</strong>
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      {formatNumberPlain(settlementBreakdown.baseContractAmount)}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      {isLaborContract ? 'Giá trị Gross HĐ gốc' : 'Bao gồm VAT'}
                    </td>
                  </tr>

                  {/* 2. Chênh lệch Nghiệm thu khối lượng thực tế (+/-) — CHỈ HIỆN nếu có tăng/giảm */}
                  {settlementBreakdown.hasVolumeAdjustment && (
                    <tr data-testid="dntt-settlement-row-volume-delta">
                      <td className="border border-slate-800 px-2.5 py-2">
                        <span>Chênh lệch Nghiệm thu khối lượng thực tế (+/-):</span>
                      </td>
                      <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold text-slate-950">
                        {formatSignedNumberPlain(settlementBreakdown.volumeAdjustmentDelta)}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                      <td className="border border-slate-800 px-2.5 py-2 text-[11.5px] italic">
                        {settlementBreakdown.volumeAdjustmentNote ||
                          'Căn cứ Biên bản nghiệm thu khối lượng thực tế'}
                      </td>
                    </tr>
                  )}

                  {/* 3. Giá trị Phụ lục Hợp đồng phát sinh (Nếu có) — CHỈ HIỆN nếu có lập Phụ lục */}
                  {settlementBreakdown.hasAddendums && (
                    <tr data-testid="dntt-settlement-row-addendum">
                      <td className="border border-slate-800 px-2.5 py-2">
                        <span>Giá trị Phụ lục Hợp đồng phát sinh (Nếu có):</span>
                      </td>
                      <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                        +{formatNumberPlain(settlementBreakdown.addendumTotal)}
                      </td>
                      <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                      <td className="border border-slate-800 px-2.5 py-2 text-[11.5px] italic">
                        Số Phụ lục HĐ:{' '}
                        {settlementBreakdown.addendums
                          .map((a) => a.contractNumber)
                          .join(', ')}
                      </td>
                    </tr>
                  )}

                  {/* 4. TỔNG GIÁ TRỊ HỢP ĐỒNG / QUYẾT TOÁN HIỆN TẠI */}
                  <tr
                    data-testid="dntt-settlement-row-total"
                    className="bg-slate-100 font-bold"
                  >
                    <td className="border border-slate-800 px-2.5 py-2 uppercase">
                      {showFinalSettlementTable
                        ? 'TỔNG GIÁ TRỊ QUYẾT TOÁN CUỐI CÙNG:'
                        : 'TỔNG GIÁ TRỊ HỢP ĐỒNG / QUYẾT TOÁN HIỆN TẠI:'}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular">
                      <span className="inline-flex items-start justify-end">
                        <span>{formatNumberPlain(settlementBreakdown.totalFinalSettlement)}</span>
                        {renderFieldPin('contractTotalAmount', 'Tổng giá trị Hợp đồng / Quyết toán', 'dntt-audit-pin-contractTotalAmount')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px] font-normal">
                      {settlementBreakdown.hasVolumeAdjustment &&
                      settlementBreakdown.hasAddendums
                        ? '= (1) + (2) + (3)'
                        : settlementBreakdown.hasVolumeAdjustment
                        ? '= HĐ gốc + Chênh lệch KL'
                        : settlementBreakdown.hasAddendums
                        ? '= HĐ gốc + Phụ lục HĐ'
                        : 'Theo giá trị HĐ gốc'}
                    </td>
                  </tr>

                  {/* 5. Lũy kế đã thanh toán các đợt trước */}
                  <tr data-testid="dntt-settlement-row-prior-paid">
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Trừ: Lũy kế đã thanh toán các đợt trước:</span>
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      {settlementBreakdown.priorPaidTotal > 0
                        ? `-${formatNumberPlain(settlementBreakdown.priorPaidTotal)}`
                        : '0'}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      {settlementBreakdown.priorPaidItems.length > 0 ? (
                        <div className="space-y-0.5">
                          {settlementBreakdown.priorPaidItems.map((item) => (
                            <div key={item.id}>
                              • {item.label}:{' '}
                              <strong className="font-mono-tabular">
                                {formatNumberPlain(item.amount)}
                              </strong>{' '}
                              VND
                              {item.paidDate
                                ? ` (ngày ${formatDateVN(item.paidDate)})`
                                : ''}
                            </div>
                          ))}
                        </div>
                      ) : (
                        'Chưa thanh toán đợt trước'
                      )}
                    </td>
                  </tr>

                  {/* 6. Giá trị giữ lại Bảo hành (Nếu có) */}
                  <tr data-testid="dntt-settlement-row-warranty">
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Trừ: Giá trị giữ lại Bảo hành (Nếu có):</span>
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      {settlementBreakdown.warrantyRetentionAmount > 0
                        ? `-${formatNumberPlain(
                            settlementBreakdown.warrantyRetentionAmount
                          )}`
                        : '0'}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      {settlementBreakdown.warrantyRetentionAmount > 0
                        ? `Giữ lại ${settlementBreakdown.warrantyRetentionPercent}%${
                            settlementBreakdown.warrantyMonths > 0
                              ? ` (${settlementBreakdown.warrantyMonths} tháng)`
                              : ''
                          }`
                        : 'Không áp dụng'}
                    </td>
                  </tr>

                  {/* 7A. Chi tiết Gross & Thuế TNCN nếu là Nhân công (LABOR) */}
                  {isLaborContract && (
                    <>
                      <tr>
                        <td className="border border-slate-800 px-2.5 py-2">
                          <span>
                            Giá trị đề nghị đợt này (Gross — {paymentRequest.installmentLabel}):
                          </span>
                        </td>
                        <td
                          data-testid="dntt-labor-gross-cell"
                          className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold"
                        >
                          {formatNumberPlain(displayedLaborGross)}
                        </td>
                        <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                        <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                          Giá trị trước thuế ({installmentPercent}%)
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-800 px-2.5 py-2">
                          <span>Trừ: Thuế TNCN ({laborTncnRate}%) khấu trừ tại nguồn:</span>
                        </td>
                        <td
                          data-testid="dntt-labor-tncn-cell"
                          className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold"
                        >
                          {displayedLaborTncn > 0
                            ? `-${formatNumberPlain(displayedLaborTncn)}`
                            : '0'}
                        </td>
                        <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                        <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                          Khấu trừ thuế TNCN {laborTncnRate}%
                        </td>
                      </tr>
                    </>
                  )}

                  {/* 7B. Dòng Đề nghị thanh toán đợt này tô nền xám đậm */}
                  <tr
                    data-testid="dntt-settlement-row-final-payable"
                    className="bg-slate-300 font-bold text-slate-950"
                  >
                    <td className="border border-slate-800 px-2.5 py-2.5">
                      <div>This time payment</div>
                      <div className="text-[12px]">
                        {showFinalSettlementTable
                          ? 'Giá trị thanh toán quyết toán lần này'
                          : isLaborContract
                          ? `Thực trả đợt này — Net (${paymentRequest.installmentLabel})`
                          : `Giá trị đề nghị thanh toán đợt này (${paymentRequest.installmentLabel})`}
                      </div>
                    </td>
                    <td
                      data-testid="dntt-actual-payment-cell"
                      className={`border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular text-[13px] ${fieldHighlight(
                        'actualPaymentAmount',
                        true
                      )}`}
                    >
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={displayedActualAmount}
                            onChangeValue={(val) => {
                              setActualPaymentAmount(val);
                              setRequestedAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-bold text-[13px] bg-transparent border border-transparent hover:border-slate-500 focus:border-blue-600 focus:bg-white/80 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(displayedActualAmount)}</span>
                        )}
                        {renderFieldPin(['actualPaymentAmount', 'requestedAmount'], 'Giá trị thanh toán lần này', 'dntt-audit-pin-actualPaymentAmount')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2.5 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2.5 text-[11.5px] font-normal">
                      <span className="inline-flex items-start w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <AutoGrowTextarea
                            value={note}
                            placeholder={
                              isLaborContract
                                ? 'Số tiền thực chi cho tổ thợ (Net)'
                                : `Tỷ lệ ${installmentPercent}%`
                            }
                            onChange={(val) => {
                              setNote(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-[11.5px] bg-transparent border border-transparent hover:border-slate-500 focus:border-blue-600 focus:bg-white/80 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                            printClassName="text-[11.5px]"
                          />
                        ) : (
                          <span className="whitespace-pre-wrap break-words">
                            {stripBankReceiptTag(paymentRequest.accountantAdjustmentNote) ||
                              paymentRequest.adHocReason ||
                              note ||
                              (isLaborContract
                                ? 'Số tiền thực chi cho tổ thợ (Net)'
                                : `Tỷ lệ ${installmentPercent}%`)}
                          </span>
                        )}
                        {renderFieldPin(['note', 'installmentPercent'], 'Ghi chú / Tỷ lệ đợt')}
                      </span>
                    </td>
                  </tr>

                  {/* 8. Giá trị còn lại chưa thanh toán sau đợt này */}
                  <tr
                    data-testid="dntt-settlement-row-remaining"
                    className="bg-slate-50 font-semibold"
                  >
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Giá trị còn lại chưa thanh toán sau đợt này:</span>
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-bold">
                      {formatNumberPlain(remainingUnpaidAfterThis)}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px] font-normal italic">
                      {remainingUnpaidAfterThis === 0
                        ? settlementBreakdown.warrantyRetentionAmount > 0
                          ? 'Đã thanh toán hết phần đến hạn (chưa tính tiền giữ BH)'
                          : 'Đã thanh toán đủ 100% giá trị quyết toán'
                        : 'Số dư còn lại thanh toán các đợt tiếp theo'}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : isLaborContract ? (
              <table
                data-testid="dntt-labor-breakdown-table"
                className="w-full border-collapse border border-slate-800 text-[12.5px] mb-3"
              >
                <thead>
                  <tr className="bg-slate-100 font-bold text-center">
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[38%]">
                      <div>Nội dung thanh toán</div>
                      <div className="font-normal text-[11px]">Payment Description</div>
                    </th>
                    <th className="border border-slate-800 px-2 py-2 w-[10%]">Tỷ lệ</th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right w-[23%]">
                      <div>Amount (Net after PIT)</div>
                      <div className="font-normal text-[11px]">
                        Giá trị thanh toán (Thực nhận sau TNCN)
                      </div>
                    </th>
                    <th className="border border-slate-800 px-2 py-2 w-[9%]">Đơn vị</th>
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[20%]">
                      Ghi chú
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Giá trị Báo giá</span>
                      <span className="block text-[11px] text-slate-600 italic">
                        (Giá trị Hợp đồng giao khoán Gross)
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      100%
                    </td>
                    <td
                      data-testid="dntt-labor-gross-cell"
                      className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold"
                    >
                      <span className="inline-flex items-start justify-end">
                        <span>{formatNumberPlain(displayedLaborGross)}</span>
                        {renderFieldPin('contractTotalAmount', 'Giá trị Gross')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      Giá trị Gross
                    </td>
                  </tr>

                  <tr>
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Thuế TNCN {laborTncnRate || 10}%</span>
                      <span className="block text-[11px] text-slate-600 italic">
                        (Personal Income Tax {laborTncnRate || 10}% withheld)
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      {laborTncnRate || 10}%
                    </td>
                    <td
                      data-testid="dntt-labor-tncn-cell"
                      className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold"
                    >
                      {formatNumberPlain(displayedLaborTncn)}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      Khấu trừ tại nguồn
                    </td>
                  </tr>

                  <tr>
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>Giá trị thanh toán lần này</span>
                      <span className="block text-[11px] text-slate-600 italic">
                        ({paymentRequest.installmentLabel})
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      <span className="inline-flex items-center justify-center">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={installmentPercent}
                            onChange={(e) => {
                              setInstallmentPercent(Number(e.target.value) || 0);
                              setInlineDirty(true);
                            }}
                            className="w-12 text-center font-mono-tabular bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-0.5 print:border-0"
                          />
                        ) : (
                          <span>{installmentPercent}</span>
                        )}
                        <span>%</span>
                        {renderFieldPin('installmentPercent', 'Tỷ lệ thanh toán (%)')}
                      </span>
                    </td>
                    <td
                      data-testid="dntt-labor-net-cell"
                      className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold"
                    >
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={displayedActualAmount}
                            onChangeValue={(val) => {
                              setActualPaymentAmount(val);
                              setRequestedAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-semibold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(displayedActualAmount)}</span>
                        )}
                        {renderFieldPin('requestedAmount', 'Giá trị đề nghị đợt này')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      <span className="inline-flex items-start w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <AutoGrowTextarea
                            value={note}
                            placeholder="Thực trả cho thợ (Net)"
                            onChange={(val) => {
                              setNote(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-[11.5px] bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                            printClassName="text-[11.5px]"
                          />
                        ) : (
                          <span className="whitespace-pre-wrap break-words">{note || 'Thực trả cho thợ (Net)'}</span>
                        )}
                        {renderFieldPin('note', 'Ghi chú')}
                      </span>
                    </td>
                  </tr>

                  {/* Highlighted Gray Summary Row */}
                  <tr className="bg-slate-200 font-bold">
                    <td className="border border-slate-800 px-2.5 py-2.5" colSpan={2}>
                      <div>This time payment</div>
                      <div className="text-[12px]">Giá trị thanh toán lần này</div>
                    </td>
                    <td
                      data-testid="dntt-actual-payment-cell"
                      className={`border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular ${fieldHighlight(
                        'actualPaymentAmount',
                        true
                      )}`}
                    >
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={displayedActualAmount}
                            onChangeValue={(val) => {
                              setActualPaymentAmount(val);
                              setRequestedAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-bold bg-transparent border border-transparent hover:border-slate-500 focus:border-blue-600 focus:bg-white/80 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(displayedActualAmount)}</span>
                        )}
                        {renderFieldPin('actualPaymentAmount', 'Giá trị thanh toán lần này', 'dntt-audit-pin-actualPaymentAmount')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2.5 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2.5 text-[11.5px] font-normal">
                      {stripBankReceiptTag(paymentRequest.accountantAdjustmentNote)}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <table className="w-full border-collapse border border-slate-800 text-[12.5px] mb-3">
                <thead>
                  <tr className="bg-slate-100 font-bold text-center">
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[34%]">
                      Nội dung thanh toán
                    </th>
                    <th className="border border-slate-800 px-2 py-2 w-[10%]">Tỷ lệ</th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right w-[24%]">
                      <div>
                        {hasVatOnLinkedPo ? 'Amount (Included VAT)' : 'Amount (VND)'}
                      </div>
                      <div className="font-normal text-[11px]">
                        {hasVatOnLinkedPo
                          ? 'Giá trị thanh toán (Đã gồm VAT)'
                          : 'Giá trị thanh toán (Không VAT)'}
                      </div>
                    </th>
                    <th className="border border-slate-800 px-2 py-2 w-[9%]">Đơn vị</th>
                    <th className="border border-slate-800 px-2.5 py-2 text-left w-[23%]">
                      Ghi chú
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-slate-800 px-2.5 py-2">
                      {basisType === 'CONTRACT'
                        ? 'Giá trị Hợp đồng'
                        : 'Giá trị Đơn đặt hàng (PO)'}
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      100%
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={sheetContractTotalAmount}
                            onChangeValue={(val) => {
                              setContractTotalAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-semibold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(sheetContractTotalAmount)}</span>
                        )}
                        {renderFieldPin('contractTotalAmount', 'Giá trị Hợp đồng (bao gồm VAT)', 'dntt-audit-pin-contractTotalAmount')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      Bao gồm VAT
                    </td>
                  </tr>

                  <tr>
                    <td className="border border-slate-800 px-2.5 py-2">
                      <span>
                        Giá trị thanh toán lần {paymentRequest.installmentOrder}
                      </span>
                      <span className="block text-[11px] text-slate-600 italic">
                        ({paymentRequest.installmentLabel})
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center font-mono-tabular">
                      <span className="inline-flex items-center justify-center">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={installmentPercent}
                            onChange={(e) => {
                              const pct = Number(e.target.value) || 0;
                              setInstallmentPercent(pct);
                              const computed = Math.round((contractTotalAmount * pct) / 100);
                              setRequestedAmount(computed);
                              setActualPaymentAmount(computed);
                              setInlineDirty(true);
                            }}
                            className="w-12 text-center font-mono-tabular bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-0.5 print:border-0"
                          />
                        ) : (
                          <span>{installmentPercent}</span>
                        )}
                        <span>%</span>
                        {renderFieldPin('installmentPercent', 'Tỷ lệ thanh toán (%)')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono-tabular font-semibold">
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={requestedAmount}
                            onChangeValue={(val) => {
                              setRequestedAmount(val);
                              setActualPaymentAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-semibold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(requestedAmount)}</span>
                        )}
                        {renderFieldPin('requestedAmount', 'Giá trị đề nghị đợt này')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2 text-[11.5px]">
                      <span className="inline-flex items-start w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <AutoGrowTextarea
                            value={note}
                            placeholder="Nhập lý do / ghi chú..."
                            onChange={(val) => {
                              setNote(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-[11.5px] bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                            printClassName="text-[11.5px]"
                          />
                        ) : (
                          <span className="whitespace-pre-wrap break-words">{note}</span>
                        )}
                        {renderFieldPin('note', 'Ghi chú')}
                      </span>
                    </td>
                  </tr>

                  {/* Highlighted Gray Summary Row */}
                  <tr className="bg-slate-200 font-bold">
                    <td className="border border-slate-800 px-2.5 py-2.5" colSpan={2}>
                      <div>This time payment</div>
                      <div className="text-[12px]">Giá trị thanh toán lần này</div>
                    </td>
                    <td
                      data-testid="dntt-actual-payment-cell"
                      className={`border border-slate-800 px-2.5 py-2.5 text-right font-mono-tabular ${fieldHighlight(
                        'actualPaymentAmount',
                        true
                      )}`}
                    >
                      <span className="inline-flex items-start justify-end w-full">
                        {canMutateDntt && !isUnsavedDraft ? (
                          <CurrencyInput
                            value={displayedActualAmount}
                            onChangeValue={(val) => {
                              setActualPaymentAmount(val);
                              setRequestedAmount(val);
                              setInlineDirty(true);
                            }}
                            className="w-full text-right font-mono-tabular font-bold bg-transparent border border-transparent hover:border-slate-500 focus:border-blue-600 focus:bg-white/80 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          />
                        ) : (
                          <span>{formatNumberPlain(displayedActualAmount)}</span>
                        )}
                        {renderFieldPin('actualPaymentAmount', 'Giá trị thanh toán lần này', 'dntt-audit-pin-actualPaymentAmount')}
                      </span>
                    </td>
                    <td className="border border-slate-800 px-2 py-2.5 text-center">VND</td>
                    <td className="border border-slate-800 px-2.5 py-2.5 text-[11.5px] font-normal">
                      {stripBankReceiptTag(paymentRequest.accountantAdjustmentNote)}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}

            {/* Amount in Vietnamese Words */}
            <p className="mb-5 text-[13px]">
              <strong>Bằng chữ:</strong>{' '}
              <em data-testid="dntt-amount-in-words" className="font-bold">
                {amountInWords}
              </em>
            </p>

            {/* Bank Account Information Block (Freely Editable Inline) */}
            <div className="mb-1.5">
              {canMutateDntt && !isUnsavedDraft ? (
                <input
                  type="text"
                  value={dnttLabels.bankHeading}
                  onChange={(e) => {
                    setDnttLabels((prev) => ({ ...prev, bankHeading: e.target.value }));
                    setInlineDirty(true);
                  }}
                  className="w-full font-bold text-[12.5px] bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                />
              ) : (
                <p className="font-bold text-[12.5px]">{dnttLabels.bankHeading}</p>
              )}
            </div>
            <table className="w-full border-collapse border border-slate-800 text-[12.5px] mb-6">
              <tbody>
                <tr>
                  <td className="border border-slate-800 px-3 py-2 font-semibold w-[36%] bg-slate-50">
                    Account No. (VND) / Tài khoản số:
                  </td>
                  <td
                    className={`border border-slate-800 px-3 py-2 font-mono-tabular font-bold ${fieldHighlight(
                      'bankAccountNumber'
                    )}`}
                  >
                    <span className="inline-flex items-start w-full">
                      {canMutateDntt && !isUnsavedDraft ? (
                        <input
                          type="text"
                          value={bankAccountNumber}
                          placeholder="Nhập số tài khoản..."
                          onChange={(e) => {
                            setBankAccountNumber(e.target.value);
                            setInlineDirty(true);
                          }}
                          className="w-full font-mono-tabular font-bold bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                        />
                      ) : (
                        <span>{bankAccountNumber || '—'}</span>
                      )}
                      {renderFieldPin('bankAccountNumber', 'Số tài khoản (VND)')}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td className="border border-slate-800 px-3 py-2 font-semibold bg-slate-50">
                    Beneficiary / Bên thụ hưởng:
                  </td>
                  <td
                    className={`border border-slate-800 px-3 py-2 font-bold uppercase ${fieldHighlight(
                      'beneficiaryName'
                    )}`}
                  >
                    <span className="inline-flex items-start w-full">
                      {canMutateDntt && !isUnsavedDraft ? (
                        <AutoGrowTextarea
                          value={beneficiaryName}
                          placeholder={partnerName || 'Nhập tên người/đơn vị thụ hưởng...'}
                          onChange={(val) => {
                            setBeneficiaryName(val);
                            setInlineDirty(true);
                          }}
                          className="w-full font-bold uppercase bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                          printClassName="font-bold uppercase"
                        />
                      ) : (
                        <span className="whitespace-pre-wrap break-words">{beneficiaryName || partnerName || '—'}</span>
                      )}
                      {renderFieldPin('beneficiaryName', 'Bên thụ hưởng')}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td className="border border-slate-800 px-3 py-2 font-semibold bg-slate-50">
                    At / Tại Ngân hàng:
                  </td>
                  <td
                    className={`border border-slate-800 px-3 py-2 ${fieldHighlight(
                      'bankName'
                    )}`}
                  >
                    <span className="inline-flex items-start w-full">
                      {canMutateDntt && !isUnsavedDraft ? (
                        <AutoGrowTextarea
                          value={bankName}
                          placeholder="Nhập tên ngân hàng / chi nhánh..."
                          onChange={(val) => {
                            setBankName(val);
                            setInlineDirty(true);
                          }}
                          className="w-full bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-blue-50/40 focus:outline-none rounded px-1 py-0.5 print:border-0 print:p-0"
                        />
                      ) : (
                        <span className="whitespace-pre-wrap break-words">{bankName || '—'}</span>
                      )}
                      {renderFieldPin('bankName', 'Tại Ngân hàng')}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Date Line + 4-Column Role-Based Signature Block with Inline Sign/Approve Buttons */}
            <div className="nikkoh-signature-keep print-avoid-break">
              {/* Date Line */}
              <div className="text-right italic mb-4 text-[12.5px]">
                <span className={`inline-flex items-center gap-1.5 ${fieldHighlight('requestDate', true)}`}>
                  <span>Ngày {dateParts.dd} tháng {dateParts.mm} năm {dateParts.yyyy}</span>
                  {canMutateDntt && !isUnsavedDraft && (
                    <input
                      type="date"
                      value={requestDate}
                      onChange={(e) => {
                        setRequestDate(e.target.value);
                        setInlineDirty(true);
                      }}
                      title="Chọn ngày lập ĐNTT"
                      className="no-print text-[11px] not-italic font-sans bg-transparent border border-slate-200 hover:border-slate-400 focus:border-blue-500 rounded px-1 py-0.5"
                    />
                  )}
                  {renderFieldPin('requestDate', 'Ngày lập ĐNTT')}
                </span>
              </div>

              {/* 4-Column Role-Based Signatures */}
              {(() => {
                const isRequesterSigned = Boolean(
                  paymentRequest.requesterSignature || isPurchasingSubmitted
                );
                const requesterSignedName =
                  paymentRequest.requesterSignature?.userName || requesterName || '';
                const requesterSignedAt =
                  paymentRequest.requesterSignature?.signedAt ||
                  (isRequesterSigned ? paymentRequest.completedAt : '');
                const requesterSigImg =
                  requesterSigUrl ||
                  paymentRequest.requesterSignature?.signatureUrl ||
                  (paymentRequest.requesterSignature?.userId
                    ? users.find((u) => u.id === paymentRequest.requesterSignature?.userId)
                        ?.signatureUrl
                    : undefined);

                const isPmSigned = Boolean(paymentRequest.technicalApproval);
                const pmSignedName = paymentRequest.technicalApproval?.userName || '';
                const pmSignedAt = paymentRequest.technicalApproval?.signedAt || '';
                const pmSigImg =
                  paymentRequest.technicalApproval?.signatureUrl ||
                  (paymentRequest.technicalApproval?.userId
                    ? users.find((u) => u.id === paymentRequest.technicalApproval?.userId)
                        ?.signatureUrl
                    : undefined);

                const isAcctSigned = Boolean(
                  paymentRequest.accountantApproval ||
                    isAccountantSigned ||
                    (isPaid && (paymentRequest.paidByName || paymentRequest.accountantApprovedByName))
                );
                const acctSignedName =
                  paymentRequest.accountantApproval?.userName ||
                  acctName ||
                  paymentRequest.accountantApprovedByName ||
                  paymentRequest.paidByName ||
                  '';
                const acctSignedAt =
                  paymentRequest.accountantApproval?.signedAt ||
                  paymentRequest.accountantApprovedAt ||
                  '';
                const acctSigImg =
                  acctSigUrl ||
                  paymentRequest.accountantApproval?.signatureUrl ||
                  (paymentRequest.accountantApproval?.userId
                    ? users.find((u) => u.id === paymentRequest.accountantApproval?.userId)
                        ?.signatureUrl
                    : undefined);

                const isDirSigned = Boolean(
                  paymentRequest.directorApproval ||
                    (showDirectorApprovedStamp && linkedPoForLock?.directorApproval) ||
                    (isPaid && paymentRequest.directorApproval)
                );
                const effectiveDirApproval =
                  paymentRequest.directorApproval ||
                  (showDirectorApprovedStamp ? linkedPoForLock?.directorApproval : undefined);
                const dirSignedName =
                  effectiveDirApproval?.userName || dirName || '';
                const dirSignedAt = effectiveDirApproval?.signedAt || '';
                const dirSigImg =
                  dirSigUrl ||
                  effectiveDirApproval?.signatureUrl ||
                  (effectiveDirApproval?.userId
                    ? users.find((u) => u.id === effectiveDirApproval?.userId)
                        ?.signatureUrl
                    : undefined);

                const dnttCreatorUser = linkedPo?.createdById
                  ? users.find((u) => u.id === linkedPo.createdById)
                  : undefined;
                const isDirectorOriginatedDntt = Boolean(
                  dnttCreatorUser?.role === 'SUPER_ADMIN'
                );
                // Mở quyền ký đủ vai trò: Purchasing, PM và Kế toán KHÔNG bị khóa nút ký khi Giám đốc đã APPROVED trước
                const canPurchasingSignBox =
                  !isUnsavedDraft &&
                  !isRequesterSigned &&
                  currentUser.role === 'PURCHASING';
                const canPmSignBox =
                  !isUnsavedDraft &&
                  !isPmSigned &&
                  (currentUser.role === 'PM' || currentUser.role === 'PROJECT_DIRECTOR') &&
                  Boolean(onApproveDnttTier);
                const canAccountantSignBox =
                  !isUnsavedDraft &&
                  !paymentRequest.accountantApproval &&
                  !isAccountantSigned &&
                  currentUser.role === 'ACCOUNTANT' &&
                  Boolean(onApproveDnttTier);
                const canDirectorSignBox =
                  !isUnsavedDraft &&
                  !paymentRequest.directorApproval &&
                  canApproveAsDirector(currentUser) &&
                  Boolean(onApproveDnttTier) &&
                  (canDirectorApproveNow || isDirectorOriginatedDntt || isPaid);

                return (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <div
                      data-testid="dntt-3col-signatures"
                      className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-[11.5px]"
                    >
                      {/* 1. NGƯỜI LẬP / PURCHASING */}
                      <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                        <div>
                          <p className="font-bold uppercase text-[11px] leading-tight">
                            NGƯỜI LẬP / PURCHASING
                          </p>
                          <p className="italic text-[10px] text-slate-600">(Ký, ghi rõ họ tên)</p>
                        </div>
                        <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                          {isRequesterSigned ? (
                            requesterSigImg ? (
                              <img
                                src={requesterSigImg}
                                alt={`Chữ ký ${requesterSignedName || 'Người lập'}`}
                                data-testid="dntt-sig-img-requester"
                                className="max-h-14 max-w-[120px] object-contain select-none"
                                style={{ mixBlendMode: 'multiply' }}
                              />
                            ) : (
                              <span className="italic font-semibold text-blue-900 text-sm px-2 py-1 border border-blue-200 rounded bg-blue-50/50 print:border-0 print:bg-transparent">
                                {requesterSignedName}
                              </span>
                            )
                          ) : canPurchasingSignBox ? (
                            <button
                              type="button"
                              data-testid="dntt-sig-purchasing-sign-btn"
                              disabled={saving || sigActionBusy !== null}
                              onClick={async () => {
                                setSigActionBusy('PURCHASING');
                                await handleComplete();
                                setSigActionBusy(null);
                              }}
                              className="no-print px-2.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-sans text-[11px] font-extrabold shadow-xs cursor-pointer disabled:opacity-60 transition-colors"
                            >
                              {sigActionBusy === 'PURCHASING' ? 'Đang ký...' : '✍️ Ký xác nhận'}
                            </button>
                          ) : (
                            <span className="no-print text-[10.5px] italic text-slate-400">
                              Chờ Purchasing ký
                            </span>
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[11.5px]">
                            {isRequesterSigned ? requesterSignedName : ''}
                          </p>
                          {isRequesterSigned && requesterSignedAt && (
                            <p className="text-[10px] text-slate-500 font-sans tabular-nums">
                              {formatSignedDateTime(requesterSignedAt)}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* 2. QUẢN LÝ DỰ ÁN / PM */}
                      <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                        <div>
                          <p className="font-bold uppercase text-[11px] leading-tight">
                            QUẢN LÝ DỰ ÁN / PM
                          </p>
                          <p className="italic text-[10px] text-slate-600">(Xác nhận kỹ thuật)</p>
                        </div>
                        <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                          {isPmSigned ? (
                            pmSigImg ? (
                              <img
                                src={pmSigImg}
                                alt={`Chữ ký ${pmSignedName}`}
                                data-testid="dntt-sig-img-pm"
                                className="max-h-14 max-w-[120px] object-contain select-none"
                                style={{ mixBlendMode: 'multiply' }}
                              />
                            ) : (
                              <span className="italic font-semibold text-emerald-900 text-sm px-2 py-1 border border-emerald-200 rounded bg-emerald-50/50 print:border-0 print:bg-transparent">
                                {pmSignedName}
                              </span>
                            )
                          ) : canPmSignBox && onApproveDnttTier ? (
                            <button
                              type="button"
                              data-testid="dntt-sig-pm-confirm-btn"
                              disabled={saving || sigActionBusy !== null}
                              onClick={async () => {
                                setSigActionBusy('PM');
                                setErrorMsg(null);
                                const res = await onApproveDnttTier(paymentRequest.id, 'TECHNICAL');
                                setSigActionBusy(null);
                                if (res && res.ok === false) {
                                  setErrorMsg(res.error || 'Không thể xác nhận ĐNTT.');
                                } else {
                                  setSuccessMsg('Quản lý dự án (PM) đã xác nhận ĐNTT thành công!');
                                }
                              }}
                              className="no-print px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-sans text-[11px] font-extrabold shadow-xs cursor-pointer disabled:opacity-60 transition-colors"
                            >
                              {sigActionBusy === 'PM' ? 'Đang xác nhận...' : '✅ Xác nhận PO'}
                            </button>
                          ) : (
                            <span className="no-print text-[10.5px] italic text-slate-400">
                              {isPaid ? 'Đã thanh toán' : 'Chờ PM xác nhận'}
                            </span>
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[11.5px]">
                            {isPmSigned ? pmSignedName : ''}
                          </p>
                          {isPmSigned && pmSignedAt && (
                            <p className="text-[10px] text-slate-500 font-sans tabular-nums">
                              {formatSignedDateTime(pmSignedAt)}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* 3. KIỂM TRA / KẾ TOÁN */}
                      <div className="flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                        <div>
                          <p className="font-bold uppercase text-[11px] leading-tight">
                            KIỂM TRA / KẾ TOÁN
                          </p>
                          <p className="italic text-[10px] text-slate-600">(Xác nhận hồ sơ)</p>
                        </div>
                        <div className="min-h-[72px] w-full flex flex-col items-center justify-center my-1.5">
                          {isAcctSigned ? (
                            acctSigImg ? (
                              <img
                                src={acctSigImg}
                                alt={`Chữ ký ${acctSignedName || 'Kế toán'}`}
                                data-testid="dntt-sig-img-accountant"
                                className="max-h-14 max-w-[120px] object-contain select-none"
                                style={{ mixBlendMode: 'multiply' }}
                              />
                            ) : (
                              <span className="italic font-semibold text-indigo-900 text-sm px-2 py-1 border border-indigo-200 rounded bg-indigo-50/50 print:border-0 print:bg-transparent">
                                {acctSignedName}
                              </span>
                            )
                          ) : canAccountantSignBox && onApproveDnttTier ? (
                            <div className="no-print flex flex-col gap-1.5 w-full">
                              <button
                                type="button"
                                data-testid="dntt-sig-accountant-confirm-btn"
                                disabled={saving || sigActionBusy !== null}
                                onClick={async () => {
                                  setSigActionBusy('ACCOUNTANT');
                                  setErrorMsg(null);
                                  const res = await onApproveDnttTier(paymentRequest.id, 'ACCOUNTANT');
                                  setSigActionBusy(null);
                                  if (res && res.ok === false) {
                                    setErrorMsg(res.error || 'Không thể xác nhận hồ sơ ĐNTT.');
                                  } else {
                                    setShowReturnBox(false);
                                    setSuccessMsg('Kế toán đã xác nhận hồ sơ ĐNTT thành công!');
                                  }
                                }}
                                className="w-full px-2.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-sans text-[11px] font-extrabold shadow-xs cursor-pointer disabled:opacity-60 transition-colors"
                              >
                                {sigActionBusy === 'ACCOUNTANT'
                                  ? 'Đang ký...'
                                  : '✅ Kiểm tra hồ sơ'}
                              </button>
                              {onAccountantReturn && (
                                <button
                                  type="button"
                                  data-testid="dntt-sig-accountant-return-btn"
                                  disabled={saving || sigActionBusy !== null}
                                  onClick={() => setShowReturnBox((v) => !v)}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-sans text-[11px] font-bold shadow-xs cursor-pointer disabled:opacity-60 transition-colors"
                                >
                                  ↩️ Trả lại
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="no-print text-[10.5px] italic text-slate-400">
                              {!isRequesterSigned
                                ? 'Chờ Purchasing ký lập phiếu'
                                : 'Chờ Kế toán xác nhận'}
                            </span>
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <p className="font-semibold text-[11.5px]">
                            {isAcctSigned ? acctSignedName : ''}
                          </p>
                          {isAcctSigned && acctSignedAt && (
                            <p className="text-[10px] text-slate-500 font-sans tabular-nums">
                              {formatSignedDateTime(acctSignedAt)}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* 4. BAN GIÁM ĐỐC / APPROVED BY */}
                      <div className="relative flex flex-col items-center justify-between border border-slate-200/80 rounded-lg p-2 print:border-0">
                        <div>
                          <p className="font-bold uppercase text-[11px] leading-tight">
                            BAN GIÁM ĐỐC / APPROVED BY
                          </p>
                          <p className="italic text-[10px] text-slate-600">(Ký duyệt, đóng dấu)</p>
                        </div>
                        <div className="min-h-[72px] w-full flex flex-col items-center justify-center relative my-1.5 gap-1.5">
                          {isDirSigned ? (
                            <>
                              {dirSigImg ? (
                                <img
                                  src={dirSigImg}
                                  alt={`Chữ ký ${dirSignedName}`}
                                  data-testid="dntt-sig-img-director"
                                  className="max-h-14 max-w-[120px] object-contain select-none relative z-10"
                                  style={{ mixBlendMode: 'multiply' }}
                                />
                              ) : (
                                <span className="italic font-bold text-rose-900 text-sm px-2 py-1 border border-rose-200 rounded bg-rose-50/50 print:border-0 print:bg-transparent">
                                  {dirSignedName}
                                </span>
                              )}
                              {showDirectorApprovedStamp && (
                                <div className="absolute -top-2 -right-2 z-20 pointer-events-none">
                                  <ApprovedRedStamp
                                    approvedDate={directorApprovedDate}
                                    size="sm"
                                  />
                                </div>
                              )}
                            </>
                          ) : canDirectorSignBox && onApproveDnttTier ? (
                            <div className="no-print flex flex-col gap-1.5 w-full">
                              <button
                                type="button"
                                data-testid="dntt-sig-director-approve-btn"
                                disabled={saving || sigActionBusy !== null}
                                onClick={async () => {
                                  setSigActionBusy('DIRECTOR_APPROVE');
                                  setErrorMsg(null);
                                  const res = await onApproveDnttTier(paymentRequest.id, 'DIRECTOR');
                                  setSigActionBusy(null);
                                  if (res && res.ok === false) {
                                    setErrorMsg(res.error || 'Không thể phê duyệt ĐNTT.');
                                  } else {
                                    setDirectorReturnOpen(false);
                                    setSuccessMsg('Ban Giám đốc đã phê duyệt ĐNTT (APPROVED)!');
                                  }
                                }}
                                className="w-full py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-sans text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
                              >
                                {sigActionBusy === 'DIRECTOR_APPROVE'
                                  ? 'Đang duyệt...'
                                  : '✅ Phê duyệt'}
                              </button>
                              {onAccountantReturn && (
                                <button
                                  type="button"
                                  data-testid="dntt-sig-director-return-btn"
                                  disabled={saving || sigActionBusy !== null}
                                  onClick={() => setDirectorReturnOpen((v) => !v)}
                                  className="w-full py-2 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-sans text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-60 transition-colors"
                                >
                                  ↩️ Trả lại
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="no-print text-[10.5px] italic text-slate-400">
                              {isPaid
                                ? 'Đã thanh toán · chờ đóng dấu bổ sung'
                                : !isRequesterSigned
                                ? 'Chờ Purchasing & Kế toán xác nhận'
                                : !isAcctSigned
                                ? 'Chờ Kế toán xác nhận hồ sơ'
                                : 'Chờ Giám đốc duyệt'}
                            </span>
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <p className="font-bold text-[11.5px]">
                            {isDirSigned ? dirSignedName : ''}
                          </p>
                          {isDirSigned && dirSignedAt && (
                            <p className="text-[10px] text-slate-500 font-sans tabular-nums">
                              {formatSignedDateTime(dirSignedAt)}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inline Return Reason Box for Director */}
                    {directorReturnOpen && canDirectorSignBox && onAccountantReturn && (
                      <div className="no-print rounded-lg border border-rose-300 bg-rose-50 p-3 flex flex-wrap items-center gap-2 font-sans text-xs">
                        <input
                          type="text"
                          value={directorReturnReason}
                          onChange={(e) => setDirectorReturnReason(e.target.value)}
                          placeholder="Nhập lý do trả lại ĐNTT để Purchasing / Kế toán chỉnh sửa..."
                          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-slate-900 focus:outline-none focus:border-rose-500"
                        />
                        <button
                          type="button"
                          disabled={sigActionBusy !== null}
                          onClick={async () => {
                            if (!directorReturnReason.trim()) {
                              setErrorMsg('Vui lòng nhập lý do trả lại.');
                              return;
                            }
                            setSigActionBusy('DIRECTOR_RETURN');
                            setErrorMsg(null);
                            const res = await onAccountantReturn(
                              paymentRequest.id,
                              directorReturnReason.trim()
                            );
                            setSigActionBusy(null);
                            if (res && res.ok === false) {
                              setErrorMsg(res.error || 'Không thể trả lại ĐNTT.');
                            } else {
                              setDirectorReturnOpen(false);
                              setDirectorReturnReason('');
                              setSuccessMsg('Đã trả lại phiếu ĐNTT để chỉnh sửa.');
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold cursor-pointer disabled:opacity-60"
                        >
                          {sigActionBusy === 'DIRECTOR_RETURN' ? 'Đang gửi...' : 'Xác nhận trả lại'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDirectorReturnOpen(false)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
          </div>
        </div>

        {/* Sticky Base Request 1-Touch Action Bar (.no-print) */}
        {!isUnsavedDraft &&
          (canSubmitDntt ||
            canConfirmPaidNow ||
            (isOverPoLimitWaitingDirector && canDirectorApproveNow && Boolean(onApproveDnttTier))) && (
            <div
              data-testid="dntt-base-sticky-bar"
              className="no-print sticky bottom-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-[0_-4px_14px_rgba(15,23,42,0.08)]"
            >
              <div className="text-xs text-slate-600 min-w-0">
                {canSubmitDntt ? (
                  <span>
                    <strong className="text-slate-900">ĐNTT {paymentRequest.installmentLabel}</strong> · Chuyển thẳng sang Kế toán sau khi gửi
                  </span>
                ) : isOverPoLimitWaitingDirector ? (
                  <span className="font-bold text-rose-700">
                    ⚠️ Vượt hạn mức PO (+{formatVND(limitEval.overLimitAmount)}) — Cần Ban Giám đốc duyệt bổ sung
                  </span>
                ) : (
                  <span>
                    <strong className="text-emerald-700">✓ Trong hạn mức PO</strong> · Kế toán có thể xác nhận chi &amp; gắn biên lai ngay
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canSubmitDntt && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleComplete()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer shadow-sm disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>💰 Gửi yêu cầu chi sang Kế toán</span>
                  </button>
                )}

                {canConfirmPaidNow && (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setShowPayConfirmModal(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-sm disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>💸 Xác nhận chi &amp; Gắn biên lai</span>
                    </button>
                    {onAccountantReturn && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setShowReturnBox((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>↩️ Trả lại Purchasing</span>
                      </button>
                    )}
                  </>
                )}

                {isOverPoLimitWaitingDirector && canDirectorApproveNow && onApproveDnttTier && (
                  <>
                    <button
                      type="button"
                      disabled={saving || sigActionBusy !== null}
                      onClick={async () => {
                        setSigActionBusy('DIRECTOR_APPROVE');
                        setErrorMsg(null);
                        const res = await onApproveDnttTier(paymentRequest.id, 'DIRECTOR');
                        setSigActionBusy(null);
                        if (res && res.ok === false) {
                          setErrorMsg(res.error || 'Không thể phê duyệt vượt hạn mức ĐNTT.');
                        } else {
                          setSuccessMsg('Ban Giám đốc đã phê duyệt vượt hạn mức ĐNTT!');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shadow-sm disabled:opacity-60"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>✅ Chấp thuận vượt hạn mức</span>
                    </button>
                    {onAccountantReturn && (
                      <button
                        type="button"
                        disabled={saving || sigActionBusy !== null}
                        onClick={() => setDirectorReturnOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>↩️ Từ chối (Kèm lý do)</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
      </div>

      {/* Popup cảnh báo chống bấm nhầm cho Kế toán */}
      <AccountantPaymentConfirmModal
        isOpen={showPayConfirmModal}
        busy={saving}
        error={errorMsg}
        info={{
          partnerName: partnerName || paymentRequest.partnerName,
          poNumber: paymentRequest.poNumberDisplay,
          dnttNumber: paymentRequest.requestNumber,
          installmentLabel: paymentRequest.installmentLabel,
          amount: canAdjustAmount ? acctPayAmount : paymentRequest.requestedAmount,
          bankAccountNumber: bankAccountNumber || paymentRequest.bankAccountNumber,
          bankName: bankName || paymentRequest.bankName,
          beneficiaryName: beneficiaryName || paymentRequest.beneficiaryName,
          initialPaidDate: acctPayDate || todayIso,
          initialVoucherNumber: acctVoucherNo,
          allowEditDateAndVoucher: true,
          extraNotice:
            canAdjustAmount && acctRemainderPreview > 0 && acctPayAmount > 0
              ? `Chi một phần theo thực tế: phần còn lại ${formatVND(acctRemainderPreview)} sẽ tự động tách thành đợt bổ sung trên PO & ĐNTT.`
              : acctReceiptUrl
              ? 'Đã đính kèm ảnh biên lai chuyển khoản — sẽ tự động lưu vào chứng từ ĐNTT & KT-02.'
              : undefined,
        }}
        onCancel={() => setShowPayConfirmModal(false)}
        onConfirm={(res) => void handleConfirmAccountantPaid(res)}
      />
    </div>
  );

  if (embedded) return modalContent;
  return createPortal(modalContent, document.body);
};
