import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { PurchaseOrder } from '../types/nikkoh';
import {
  getMissingInfoLabel,
  getPoMissingFields,
  getPoSupplementNote,
  getPoSupplementRequestedAt,
  getPoSupplementRequestedBy,
  MISSING_INFO_OPTIONS,
  MissingInfoFieldKey,
} from '../utils/poProposalWorkflow';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { extractCccdFromImages } from '../services/cccdOcrService';
import { extractQuotationFromFile } from '../services/quotationOcrService';

export interface PoSupplementPatch {
  partnerIdCardFrontUrl?: string;
  partnerIdCardBackUrl?: string;
  partnerIdCard?: string;
  partnerDob?: string;
  partnerIdCardDate?: string;
  partnerIdCardPlace?: string;
  partnerAddress?: string;
  bankAccountNumber?: string;
  bankName?: string;
  bankAccountHolder?: string;
  workScope?: string;
  partnerTaxCode?: string;
  partnerMobile?: string;
  partnerAttention?: string;
  partnerEmail?: string;
  quotationFileUrl?: string;
  quotationFileName?: string;
  supplementNote?: string;
}

interface RequestMissingInfoModalProps {
  isOpen: boolean;
  po: PurchaseOrder | null;
  onClose: () => void;
  onConfirm: (fields: MissingInfoFieldKey[], note: string) => Promise<void> | void;
}

export const RequestMissingInfoModal: React.FC<RequestMissingInfoModalProps> = ({
  isOpen,
  po,
  onClose,
  onConfirm,
}) => {
  const [selected, setSelected] = useState<MissingInfoFieldKey[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !po) return;
    setSelected(getPoMissingFields(po));
    setNote(getPoSupplementNote(po));
    setError('');
  }, [isOpen, po]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !po) return null;

  const toggle = (key: MissingInfoFieldKey) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selected.length === 0) {
      setError('Vui lòng tích chọn ít nhất 1 mục cần PM / Giám sát bổ sung.');
      return;
    }
    setSubmitting(true);
    try {
      await onConfirm(selected, note.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const recipientAudienceLabel =
    po.partnerType === 'SUBCONTRACTOR' ? 'PM phụ trách dự án' : 'PM / Giám sát';

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Yêu cầu bổ sung thông tin PO"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-rose-200 bg-rose-50 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-rose-900">
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              <h3 className="truncate text-sm font-bold">
                Yêu cầu {recipientAudienceLabel} bổ sung thông tin
              </h3>
            </div>
            <p className="mt-0.5 truncate text-xs text-rose-700">
              {po.poNumber} · {po.partnerName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-100"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          <p className="text-xs text-slate-600">
            Tích chọn đúng các thông tin còn thiếu. Khi {recipientAudienceLabel} mở hồ sơ đối tác, hệ thống sẽ tự động mở khóa đúng các ô bạn đã chọn để nhập bổ sung.
          </p>

          <div className="space-y-2">
            {MISSING_INFO_OPTIONS.map((opt) => {
              const checked = selected.includes(opt.key);
              return (
                <label
                  key={opt.key}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition-colors ${
                    checked
                      ? 'border-rose-400 bg-rose-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(opt.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">{opt.label}</div>
                    <div className="text-[11px] text-slate-500">{opt.hint}</div>
                  </div>
                </label>
              );
            })}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Ghi chú chi tiết gửi người đề xuất
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Nhờ bổ sung số tài khoản Vietcombank chính chủ để lập HĐGKTG..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}
        </form>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Gửi yêu cầu bổ sung
          </button>
        </div>
      </div>
    </div>
  );
};

const ORANGE_UNLOCKED_INPUT_CLS =
  'w-full rounded-lg border-2 border-amber-500 bg-amber-50/40 px-3 py-2 text-xs text-slate-900 focus:border-orange-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-200';

interface InlinePoSupplementPanelProps {
  projectId: string;
  po: PurchaseOrder;
  onSubmit: (
    patch: PoSupplementPatch
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  onCancel?: () => void;
  compact?: boolean;
}

export const InlinePoSupplementPanel: React.FC<InlinePoSupplementPanelProps> = ({
  projectId,
  po,
  onSubmit,
  onCancel,
  compact = false,
}) => {
  const [frontUrl, setFrontUrl] = useState(po.partnerIdCardFrontUrl ?? '');
  const [backUrl, setBackUrl] = useState(po.partnerIdCardBackUrl ?? '');
  const [idCard, setIdCard] = useState(po.partnerIdCard ?? '');
  const [dob, setDob] = useState(po.partnerDob ?? '');
  const [idCardDate, setIdCardDate] = useState(po.partnerIdCardDate ?? '');
  const [idCardPlace, setIdCardPlace] = useState(
    po.partnerIdCardPlace ?? 'Cục Cảnh sát QLHC về TTXH'
  );
  const [address, setAddress] = useState(po.partnerAddress ?? '');
  const [bankNumber, setBankNumber] = useState(po.bankAccountNumber ?? '');
  const [bankName, setBankName] = useState(po.bankName ?? '');
  const [bankHolder, setBankHolder] = useState(po.bankAccountHolder || po.partnerName || '');
  const [workScope, setWorkScope] = useState(po.workScope ?? '');
  const [taxCode, setTaxCode] = useState(po.partnerTaxCode ?? '');
  const [mobile, setMobile] = useState(po.partnerMobile ?? '');
  const [attention, setAttention] = useState(po.partnerAttention ?? '');
  const [email, setEmail] = useState(po.partnerEmail ?? '');
  const [quoteUrl, setQuoteUrl] = useState(po.quotationFileUrl ?? po.refAttachmentUrl ?? '');
  const [quoteName, setQuoteName] = useState(po.quotationFileName ?? po.refAttachmentName ?? '');
  const [supplementNote, setSupplementNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const frontFileRef = useRef<File | null>(null);
  const backFileRef = useRef<File | null>(null);
  const quoteFileRef = useRef<File | null>(null);
  const [scanningCccd, setScanningCccd] = useState(false);
  const [scanningQuote, setScanningQuote] = useState(false);
  const [quoteProgressText, setQuoteProgressText] = useState('');
  const [aiNotice, setAiNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setFrontUrl(po.partnerIdCardFrontUrl ?? '');
    setBackUrl(po.partnerIdCardBackUrl ?? '');
    setIdCard(po.partnerIdCard ?? '');
    setDob(po.partnerDob ?? '');
    setIdCardDate(po.partnerIdCardDate ?? '');
    setIdCardPlace(po.partnerIdCardPlace ?? 'Cục Cảnh sát QLHC về TTXH');
    setAddress(po.partnerAddress ?? '');
    setBankNumber(po.bankAccountNumber ?? '');
    setBankName(po.bankName ?? '');
    setBankHolder(po.bankAccountHolder || po.partnerName || '');
    setWorkScope(po.workScope ?? '');
    setTaxCode(po.partnerTaxCode ?? '');
    setMobile(po.partnerMobile ?? '');
    setAttention(po.partnerAttention ?? '');
    setEmail(po.partnerEmail ?? '');
    setQuoteUrl(po.quotationFileUrl ?? po.refAttachmentUrl ?? '');
    setQuoteName(po.quotationFileName ?? po.refAttachmentName ?? '');
    setSupplementNote('');
    setErrorMsg(null);
  }, [po.id, po.updatedAt]);

  const missingFields = getPoMissingFields(po);
  if (missingFields.length === 0) return null;

  const requested = new Set<MissingInfoFieldKey>(missingFields);
  const requestedBy = getPoSupplementRequestedBy(po);
  const requestedNote = getPoSupplementNote(po);
  const requestedAt = getPoSupplementRequestedAt(po);

  const handleScanCccd = async () => {
    if (!frontFileRef.current && !backFileRef.current && !frontUrl && !backUrl) return;
    setScanningCccd(true);
    setAiNotice(null);
    try {
      const res = await extractCccdFromImages({
        frontFile: frontFileRef.current,
        backFile: backFileRef.current,
        frontUrl: frontUrl || undefined,
        backUrl: backUrl || undefined,
      });
      if (!res.ok || !res.data) {
        setAiNotice({
          type: 'error',
          text: res.error || 'Chưa đọc được thông tin từ ảnh CCCD. Vui lòng nhập tay.',
        });
        return;
      }
      const d = res.data;
      if (d.idNumber) setIdCard(d.idNumber);
      if (d.dateOfBirth) setDob(d.dateOfBirth);
      if (d.issueDate) setIdCardDate(d.issueDate);
      if (d.issuePlace) setIdCardPlace(d.issuePlace);
      if (d.permanentAddress) setAddress(d.permanentAddress);
      setAiNotice({
        type: 'success',
        text: `✨ AI đã tự động điền ${res.extractedCount ?? 0}/6 trường từ ảnh CCCD.`,
      });
    } finally {
      setScanningCccd(false);
    }
  };

  const handleScanQuotation = async (overrideFile?: File) => {
    const source: File | string | undefined =
      overrideFile ?? quoteFileRef.current ?? (quoteUrl || undefined);
    if (!source) return;
    setScanningQuote(true);
    setQuoteProgressText('Đang chuẩn bị phân tích báo giá...');
    setAiNotice(null);
    try {
      const res = await extractQuotationFromFile(
        source,
        overrideFile?.name || quoteFileRef.current?.name || quoteName,
        (p) => setQuoteProgressText(p.message)
      );
      if (!res.ok || !res.data) {
        setAiNotice({
          type: 'error',
          text: res.error || 'AI chưa đọc được dữ liệu từ file báo giá.',
        });
        return;
      }
      const d = res.data;
      if (d.taxCodeOrId) setTaxCode(d.taxCodeOrId);
      if (d.phone) setMobile(d.phone);
      if (d.contactName) setAttention(d.contactName);
      if (d.email) setEmail(d.email);
      if (d.address) setAddress(d.address);
      if (d.bankAccountNumber) setBankNumber(d.bankAccountNumber);
      if (d.bankName) setBankName(d.bankName);
      if (d.bankAccountHolder || d.partnerName) {
        setBankHolder(d.bankAccountHolder || d.partnerName);
      }
      if (d.items.length > 0) {
        setWorkScope(d.items.map((it) => it.name).join('; '));
      }
      setAiNotice({
        type: 'success',
        text: `✨ AI đã tự động trích xuất ${res.extractedCount ?? 0} nhóm thông tin từ file báo giá.`,
      });
    } finally {
      setScanningQuote(false);
      setQuoteProgressText('');
    }
  };

  const handleFile = async (kind: 'FRONT' | 'BACK' | 'QUOTE', file: File) => {
    if (kind === 'FRONT') frontFileRef.current = file;
    else if (kind === 'BACK') backFileRef.current = file;
    else {
      quoteFileRef.current = file;
      setQuoteName(file.name);
    }
    setUploading(true);
    try {
      const folder = kind === 'QUOTE' ? 'field-proposals' : 'purchase-orders';
      const res = await uploadFileToNikkohStorage(file, folder, projectId);
      if (res.ok && res.publicUrl) {
        if (kind === 'FRONT') setFrontUrl(res.publicUrl);
        else if (kind === 'BACK') setBackUrl(res.publicUrl);
        else {
          setQuoteUrl(res.publicUrl);
          setQuoteName(res.fileName || file.name);
        }
      }
    } finally {
      setUploading(false);
    }
    if (kind === 'QUOTE') {
      void handleScanQuotation(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (requested.has('BANK_INFO') && (!bankNumber.trim() || !bankName.trim())) {
      setErrorMsg('Vui lòng nhập đầy đủ Số tài khoản và Tên ngân hàng.');
      return;
    }
    if (requested.has('OTHER') && !supplementNote.trim()) {
      setErrorMsg('Vui lòng nhập nội dung bổ sung gửi Purchasing.');
      return;
    }

    const patch: PoSupplementPatch = {};
    if (requested.has('CCCD_IMAGES')) {
      patch.partnerIdCardFrontUrl = frontUrl;
      patch.partnerIdCardBackUrl = backUrl;
    }
    if (requested.has('CCCD_INFO')) {
      patch.partnerIdCard = idCard.replace(/\D/g, '');
      patch.partnerDob = dob.trim();
      patch.partnerIdCardDate = idCardDate.trim();
      patch.partnerIdCardPlace = idCardPlace.trim();
      patch.partnerAddress = address.trim();
    }
    if (requested.has('BANK_INFO')) {
      patch.bankAccountNumber = bankNumber.trim();
      patch.bankName = bankName.trim();
      patch.bankAccountHolder = bankHolder.trim();
    }
    if (requested.has('WORK_SCOPE')) {
      patch.workScope = workScope.trim();
    }
    if (requested.has('CONTACT_TAX')) {
      patch.partnerTaxCode = taxCode.trim();
      patch.partnerMobile = mobile.trim();
      patch.partnerAttention = attention.trim();
      patch.partnerEmail = email.trim();
    }
    if (requested.has('QUOTATION_FILE')) {
      patch.quotationFileUrl = quoteUrl;
      patch.quotationFileName = quoteName;
    }
    if (supplementNote.trim()) {
      patch.supplementNote = supplementNote.trim();
    }

    setSubmitting(true);
    try {
      const res = await onSubmit(patch);
      if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
        setErrorMsg(res.error || 'Không thể lưu thông tin bổ sung.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="inline-po-supplement-panel"
      className={
        compact
          ? 'space-y-4'
          : 'no-print max-w-5xl mx-auto mt-3 rounded-2xl border-2 border-amber-400 bg-white shadow-md overflow-hidden'
      }
    >
      {/* Top reminder header listing missing fields requested by Purchasing */}
      <div
        className={
          compact
            ? 'rounded-xl border border-orange-300 bg-orange-50 p-3 text-xs text-rose-900'
            : 'border-b border-amber-300 bg-gradient-to-r from-orange-50 via-amber-50 to-rose-50 px-4 sm:px-5 py-3.5 text-xs text-rose-950'
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-extrabold text-sm text-rose-900">
                ⚠️ Purchasing yêu cầu bổ sung ({missingFields.length} mục) — {po.partnerName}
              </div>
              <div className="mt-0.5 text-[11px] text-rose-800">
                Yêu cầu bởi <span className="font-bold">{requestedBy}</span>
                {requestedAt
                  ? ` · ${new Date(requestedAt).toLocaleString('vi-VN')}`
                  : ''}
              </div>
            </div>
          </div>
          <span className="rounded-md border border-orange-300 bg-white px-2 py-0.5 text-[11px] font-bold text-orange-800">
            Đã mở khóa đúng các ô thiếu
          </span>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {missingFields.map((key) => (
            <span
              key={key}
              className="inline-flex items-center rounded-md border border-orange-300 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-900"
            >
              {getMissingInfoLabel(key)}
            </span>
          ))}
        </div>

        {requestedNote && (
          <div className="mt-2 rounded-lg border border-orange-200 bg-white/90 px-3 py-1.5 text-xs text-slate-800">
            <span className="font-bold text-rose-800">Ghi chú từ Purchasing:</span> “{requestedNote}”
          </div>
        )}
      </div>

      {/* Unlocked Orange-Bordered Form Fields */}
      <div className={compact ? 'space-y-3.5' : 'px-4 sm:px-5 py-4 space-y-3.5'}>
        {errorMsg && (
          <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
            {errorMsg}
          </div>
        )}

        {requested.has('BANK_INFO') && (
          <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <div className="text-xs font-bold text-amber-950">
              Thông tin Tài khoản ngân hàng (Cần bổ sung)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Số tài khoản *
                </label>
                <input
                  type="text"
                  required
                  data-testid="supplement-bank-number-input"
                  value={bankNumber}
                  onChange={(e) => setBankNumber(e.target.value)}
                  placeholder="VD: 0071001234567"
                  className={ORANGE_UNLOCKED_INPUT_CLS}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Ngân hàng / Chi nhánh *
                </label>
                <input
                  type="text"
                  required
                  data-testid="supplement-bank-name-input"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="VD: Vietcombank - CN TP.HCM"
                  className={ORANGE_UNLOCKED_INPUT_CLS}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tên chủ tài khoản
                </label>
                <input
                  type="text"
                  data-testid="supplement-bank-holder-input"
                  value={bankHolder}
                  onChange={(e) => setBankHolder(e.target.value)}
                  className={ORANGE_UNLOCKED_INPUT_CLS}
                />
              </div>
            </div>
          </div>
        )}

        {aiNotice && (
          <div
            className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center gap-2 border ${
              aiNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {aiNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span>{aiNotice.text}</span>
          </div>
        )}

        {requested.has('CCCD_IMAGES') && (
          <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-amber-950">Ảnh CCCD 2 mặt (Cần bổ sung)</div>
              <button
                type="button"
                data-testid="supplement-cccd-ocr-btn"
                disabled={
                  scanningCccd ||
                  (!frontFileRef.current && !backFileRef.current && !frontUrl && !backUrl)
                }
                onClick={() => void handleScanCccd()}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 cursor-pointer"
              >
                {scanningCccd ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>✨ AI Đọc dữ liệu từ ảnh CCCD</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-amber-500 bg-white p-3 text-center text-xs hover:bg-amber-50">
                {frontUrl && (
                  <img
                    src={frontUrl}
                    alt="Mặt trước"
                    className="mb-1 h-16 w-full rounded object-cover"
                  />
                )}
                <span className="font-semibold text-amber-900">
                  {frontUrl ? '✓ Đổi mặt trước' : '+ Tải mặt trước'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile('FRONT', f);
                  }}
                />
              </label>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-amber-500 bg-white p-3 text-center text-xs hover:bg-amber-50">
                {backUrl && (
                  <img
                    src={backUrl}
                    alt="Mặt sau"
                    className="mb-1 h-16 w-full rounded object-cover"
                  />
                )}
                <span className="font-semibold text-amber-900">
                  {backUrl ? '✓ Đổi mặt sau' : '+ Tải mặt sau'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile('BACK', f);
                  }}
                />
              </label>
            </div>
          </div>
        )}

        {requested.has('CCCD_INFO') && (
          <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <div className="text-xs font-bold text-amber-950">
              Thông tin CCCD &amp; Thường trú (Cần bổ sung)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={idCard}
                onChange={(e) => setIdCard(e.target.value.replace(/\D/g, '').slice(0, 12))}
                placeholder="Số CCCD 12 số"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                placeholder="Ngày sinh (dd/mm/yyyy)"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                value={idCardDate}
                onChange={(e) => setIdCardDate(e.target.value)}
                placeholder="Ngày cấp (dd/mm/yyyy)"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                value={idCardPlace}
                onChange={(e) => setIdCardPlace(e.target.value)}
                placeholder="Nơi cấp"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Địa chỉ thường trú theo CCCD"
                className={`sm:col-span-2 ${ORANGE_UNLOCKED_INPUT_CLS}`}
              />
            </div>
          </div>
        )}

        {requested.has('WORK_SCOPE') && (
          <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <label className="block text-xs font-bold text-amber-950">
              Phạm vi / Khối lượng công việc (Cần bổ sung)
            </label>
            <textarea
              rows={3}
              data-testid="supplement-work-scope-input"
              value={workScope}
              onChange={(e) => setWorkScope(e.target.value)}
              className={ORANGE_UNLOCKED_INPUT_CLS}
            />
          </div>
        )}

        {requested.has('CONTACT_TAX') && (
          <div className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <div className="text-xs font-bold text-amber-950">
              MST / SĐT / Người liên hệ / Email (Cần bổ sung)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                data-testid="supplement-tax-input"
                value={taxCode}
                onChange={(e) => setTaxCode(e.target.value)}
                placeholder="Mã số thuế"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                data-testid="supplement-mobile-input"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="Số điện thoại"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="text"
                data-testid="supplement-attention-input"
                value={attention}
                onChange={(e) => setAttention(e.target.value)}
                placeholder="Người liên hệ"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
              <input
                type="email"
                data-testid="supplement-email-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className={ORANGE_UNLOCKED_INPUT_CLS}
              />
            </div>
          </div>
        )}

        {requested.has('QUOTATION_FILE') && (
          <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/30 p-3.5">
            <div className="text-xs font-bold text-amber-950">
              File báo giá đính kèm (Cần bổ sung)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border-2 border-amber-500 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100">
                <Upload className="h-3.5 w-3.5" />
                {quoteName ? `Đã chọn: ${quoteName} (Đổi file)` : 'Tải lên PDF / Ảnh / Excel'}
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv,.docx,.doc,.rtf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile('QUOTE', f);
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                data-testid="supplement-quotation-ocr-btn"
                disabled={scanningQuote || (!quoteFileRef.current && !quoteUrl)}
                onClick={() => void handleScanQuotation()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
              >
                {scanningQuote ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>
                  {scanningQuote
                    ? quoteProgressText || 'Đang đọc báo giá...'
                    : '✨ AI Đọc Báo giá (Tự động điền)'}
                </span>
              </button>
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Phản hồi gửi Purchasing {requested.has('OTHER') ? '*' : '(tùy chọn)'}
          </label>
          <textarea
            rows={2}
            required={requested.has('OTHER')}
            data-testid="supplement-reply-note-input"
            value={supplementNote}
            onChange={(e) => setSupplementNote(e.target.value)}
            placeholder="VD: Đã bổ sung đầy đủ MST và số tài khoản chính chủ..."
            className={
              requested.has('OTHER')
                ? ORANGE_UNLOCKED_INPUT_CLS
                : 'w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none'
            }
          />
        </div>
      </div>

      {/* Footer Submit Bar */}
      <div
        className={
          compact
            ? 'flex items-center justify-end gap-2 pt-2 border-t border-slate-200'
            : 'flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50/60 px-4 sm:px-5 py-3'
        }
      >
        {!compact && (
          <span className="text-[11px] text-amber-900 font-medium">
            Sau khi gửi, hồ sơ sẽ tự động đồng bộ Supabase và báo lại Purchasing ngay lập tức.
          </span>
        )}
        <div className="flex items-center gap-2 ml-auto">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Hủy
            </button>
          )}
          <button
            type="submit"
            data-testid="supplement-submit-gui-btn"
            disabled={submitting || uploading}
            aria-label="Gửi bổ sung cho Purchasing"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
          >
            {submitting || uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            <span>✓ Gửi bổ sung cho Purchasing</span>
          </button>
        </div>
      </div>
    </form>
  );
};

interface SupplementMissingInfoModalProps {
  isOpen: boolean;
  projectId: string;
  po: PurchaseOrder | null;
  onClose: () => void;
  onSubmit: (patch: PoSupplementPatch) => Promise<void> | void;
}

export const SupplementMissingInfoModal: React.FC<SupplementMissingInfoModalProps> = ({
  isOpen,
  projectId,
  po,
  onClose,
  onSubmit,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !po || getPoMissingFields(po).length === 0) return null;

  const requestedBy = getPoSupplementRequestedBy(po);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Bổ sung thông tin PO"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-amber-950">
              Bổ sung thông tin ngay · {po.poNumber}
            </h3>
            <p className="mt-0.5 truncate text-xs text-amber-800">
              {po.partnerName} — Yêu cầu bởi {requestedBy}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-amber-200 bg-white p-1.5 text-amber-900 hover:bg-amber-100"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <InlinePoSupplementPanel
            compact
            projectId={projectId}
            po={po}
            onCancel={onClose}
            onSubmit={async (patch) => {
              await onSubmit(patch);
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
};
