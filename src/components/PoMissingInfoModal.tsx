import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Send,
  Upload,
  X,
} from 'lucide-react';
import type { PurchaseOrder } from '../types/nikkoh';
import {
  getMissingInfoLabel,
  MISSING_INFO_OPTIONS,
  MissingInfoFieldKey,
} from '../utils/poProposalWorkflow';
import { uploadFileToNikkohStorage } from '../services/storageService';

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
    const prev = po.missingInfoRequest;
    setSelected((prev?.fields as MissingInfoFieldKey[]) ?? []);
    setNote(prev?.note ?? '');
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

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Yêu cầu bổ sung thông tin PO"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-rose-200 bg-rose-50 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-rose-900">
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              <h3 className="truncate text-sm font-bold">
                Yêu cầu PM / Giám sát bổ sung thông tin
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
            Tích chọn đúng các thông tin còn thiếu. Khi PM / Giám sát bấm{' '}
            <span className="font-semibold text-slate-900">“Bổ sung thông tin ngay”</span>, hệ thống sẽ chỉ mở đúng các ô bạn đã chọn.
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
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Gửi yêu cầu bổ sung
          </button>
        </div>
      </div>
    </div>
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
  const [frontUrl, setFrontUrl] = useState('');
  const [backUrl, setBackUrl] = useState('');
  const [idCard, setIdCard] = useState('');
  const [dob, setDob] = useState('');
  const [idCardDate, setIdCardDate] = useState('');
  const [idCardPlace, setIdCardPlace] = useState('');
  const [address, setAddress] = useState('');
  const [bankNumber, setBankNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankHolder, setBankHolder] = useState('');
  const [workScope, setWorkScope] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [mobile, setMobile] = useState('');
  const [attention, setAttention] = useState('');
  const [email, setEmail] = useState('');
  const [quoteUrl, setQuoteUrl] = useState('');
  const [quoteName, setQuoteName] = useState('');
  const [supplementNote, setSupplementNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen || !po) return;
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
  }, [isOpen, po]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !po || !po.missingInfoRequest) return null;

  const requested = new Set(
    (po.missingInfoRequest.fields ?? []) as MissingInfoFieldKey[]
  );

  const handleFile = async (
    kind: 'FRONT' | 'BACK' | 'QUOTE',
    file: File
  ) => {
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
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      await onSubmit(patch);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Bổ sung thông tin PO"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-amber-950">
              Bổ sung thông tin ngay · {po.poNumber}
            </h3>
            <p className="mt-0.5 truncate text-xs text-amber-800">
              {po.partnerName} — Yêu cầu bởi {po.missingInfoRequest.requestedByName}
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            <div className="font-bold">
              Các mục Purchasing yêu cầu ({requested.size}):
            </div>
            <div className="mt-1">
              {Array.from(requested).map((k) => getMissingInfoLabel(k)).join(' · ')}
            </div>
            {po.missingInfoRequest.note && (
              <div className="mt-1.5 rounded bg-white/80 px-2.5 py-1.5 text-slate-800">
                <span className="font-semibold">Ghi chú:</span> {po.missingInfoRequest.note}
              </div>
            )}
          </div>

          {requested.has('BANK_INFO') && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-bold text-slate-900">
                Thông tin Tài khoản ngân hàng
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Số tài khoản *
                  </label>
                  <input
                    type="text"
                    required
                    value={bankNumber}
                    onChange={(e) => setBankNumber(e.target.value)}
                    placeholder="VD: 0071001234567"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Ngân hàng / Chi nhánh *
                  </label>
                  <input
                    type="text"
                    required
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="VD: Vietcombank - CN TP.HCM"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Tên chủ tài khoản
                  </label>
                  <input
                    type="text"
                    value={bankHolder}
                    onChange={(e) => setBankHolder(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {requested.has('CCCD_IMAGES') && (
            <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-bold text-slate-900">Ảnh CCCD 2 mặt</div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 p-3 text-center text-xs hover:border-slate-500">
                  {frontUrl && (
                    <img src={frontUrl} alt="Mặt trước" className="mb-1 h-16 w-full rounded object-cover" />
                  )}
                  <span className="font-semibold">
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
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 p-3 text-center text-xs hover:border-slate-500">
                  {backUrl && (
                    <img src={backUrl} alt="Mặt sau" className="mb-1 h-16 w-full rounded object-cover" />
                  )}
                  <span className="font-semibold">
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
            <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-bold text-slate-900">
                Thông tin CCCD &amp; Thường trú
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={idCard}
                  onChange={(e) => setIdCard(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="Số CCCD 12 số"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  placeholder="Ngày sinh (dd/mm/yyyy)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={idCardDate}
                  onChange={(e) => setIdCardDate(e.target.value)}
                  placeholder="Ngày cấp (dd/mm/yyyy)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={idCardPlace}
                  onChange={(e) => setIdCardPlace(e.target.value)}
                  placeholder="Nơi cấp"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Địa chỉ thường trú theo CCCD"
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {requested.has('WORK_SCOPE') && (
            <div className="space-y-1.5 rounded-xl border border-slate-200 p-3.5">
              <label className="block text-xs font-bold text-slate-900">
                Phạm vi / Khối lượng công việc
              </label>
              <textarea
                rows={3}
                value={workScope}
                onChange={(e) => setWorkScope(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          )}

          {requested.has('CONTACT_TAX') && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-bold text-slate-900">
                MST / SĐT / Người liên hệ / Email
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={taxCode}
                  onChange={(e) => setTaxCode(e.target.value)}
                  placeholder="Mã số thuế"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="Số điện thoại"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={attention}
                  onChange={(e) => setAttention(e.target.value)}
                  placeholder="Người liên hệ"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {requested.has('QUOTATION_FILE') && (
            <div className="space-y-2 rounded-xl border border-slate-200 p-3.5">
              <div className="text-xs font-bold text-slate-900">File báo giá đính kèm</div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100">
                <Upload className="h-3.5 w-3.5" />
                {quoteName ? `Đã chọn: ${quoteName} (Đổi file)` : 'Tải lên PDF / Ảnh / Excel'}
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile('QUOTE', f);
                  }}
                />
              </label>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Phản hồi gửi Purchasing {requested.has('OTHER') ? '*' : '(tùy chọn)'}
            </label>
            <textarea
              rows={2}
              required={requested.has('OTHER')}
              value={supplementNote}
              onChange={(e) => setSupplementNote(e.target.value)}
              placeholder="Đã bổ sung đầy đủ thông tin..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </form>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Hủy
          </button>
          <button
            type="button"
            data-testid="supplement-submit-gui-btn"
            onClick={(e) => void handleSubmit(e as unknown as React.FormEvent)}
            disabled={submitting || uploading}
            aria-label="GỬI thông tin bổ sung lên Purchasing"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
          >
            {submitting || uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            Gửi bổ sung cho Purchasing
          </button>
        </div>
      </div>
    </div>
  );
};
