import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  FieldPoProposalTargetType,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import { uploadFileToNikkohStorage } from '../services/storageService';
import {
  computeAdvanceReconciliation,
  CreateFieldPoProposalPayload,
  getDisbursedOpenAdvancesForProject,
} from '../utils/siteSupervisorWorkflow';
import {
  buildProjectDraftKey,
  clearProjectFormDraft,
  readProjectFormDraft,
  writeProjectFormDraft,
} from '../utils/formDraftStorage';
import { CurrencyInput } from './CurrencyInput';

interface FieldPoProposalModalProps {
  project: Project;
  currentUser: UserAccount;
  onClose: () => void;
  onSubmit: (
    payload: CreateFieldPoProposalPayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

export const FieldPoProposalModal: React.FC<FieldPoProposalModalProps> = ({
  project,
  currentUser,
  onClose,
  onSubmit,
}) => {
  const openAdvances = useMemo(
    () => getDisbursedOpenAdvancesForProject(project, currentUser.id),
    [project, currentUser.id]
  );

  const draftKey = buildProjectDraftKey('field_po', project.id);
  const savedDraft = useMemo(
    () =>
      readProjectFormDraft<{
        targetType?: FieldPoProposalTargetType;
        partnerName?: string;
        workScope?: string;
        amount?: number;
        phone?: string;
        idCardNumber?: string;
        idCardFrontUrl?: string;
        idCardFrontName?: string;
        idCardBackUrl?: string;
        idCardBackName?: string;
        hasInvoice?: boolean;
        isPaidFromAdvance?: boolean;
        linkedAdvanceId?: string;
      }>(draftKey),
    [draftKey]
  );

  const [draftRestored, setDraftRestored] = useState<boolean>(() =>
    Boolean(savedDraft && (savedDraft.partnerName || savedDraft.workScope || savedDraft.amount))
  );
  const [targetType, setTargetType] = useState<FieldPoProposalTargetType>(
    savedDraft?.targetType ?? 'LABOR'
  );
  const [partnerName, setPartnerName] = useState(savedDraft?.partnerName ?? '');
  const [workScope, setWorkScope] = useState(savedDraft?.workScope ?? '');
  const [amount, setAmount] = useState<number>(savedDraft?.amount ?? 0);
  const [phone, setPhone] = useState(savedDraft?.phone ?? '');
  const [idCardNumber, setIdCardNumber] = useState(savedDraft?.idCardNumber ?? '');
  const [idCardFrontUrl, setIdCardFrontUrl] = useState(savedDraft?.idCardFrontUrl ?? '');
  const [idCardFrontName, setIdCardFrontName] = useState(savedDraft?.idCardFrontName ?? '');
  const [idCardBackUrl, setIdCardBackUrl] = useState(savedDraft?.idCardBackUrl ?? '');
  const [idCardBackName, setIdCardBackName] = useState(savedDraft?.idCardBackName ?? '');
  const [hasInvoice, setHasInvoice] = useState<boolean>(savedDraft?.hasInvoice ?? false);
  const [isPaidFromAdvance, setIsPaidFromAdvance] = useState<boolean>(
    savedDraft?.isPaidFromAdvance ?? false
  );
  const [linkedAdvanceId, setLinkedAdvanceId] = useState<string>(
    savedDraft?.linkedAdvanceId ?? openAdvances[0]?.id ?? ''
  );

  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!partnerName && !workScope && !amount && !phone && !idCardNumber && !idCardFrontUrl && !idCardBackUrl) {
      return;
    }
    writeProjectFormDraft(draftKey, {
      targetType,
      partnerName,
      workScope,
      amount,
      phone,
      idCardNumber,
      idCardFrontUrl,
      idCardFrontName,
      idCardBackUrl,
      idCardBackName,
      hasInvoice,
      isPaidFromAdvance,
      linkedAdvanceId,
    });
  }, [
    draftKey,
    targetType,
    partnerName,
    workScope,
    amount,
    phone,
    idCardNumber,
    idCardFrontUrl,
    idCardFrontName,
    idCardBackUrl,
    idCardBackName,
    hasInvoice,
    isPaidFromAdvance,
    linkedAdvanceId,
  ]);

  const handleClearDraft = () => {
    clearProjectFormDraft(draftKey);
    setTargetType('LABOR');
    setPartnerName('');
    setWorkScope('');
    setAmount(0);
    setPhone('');
    setIdCardNumber('');
    setIdCardFrontUrl('');
    setIdCardFrontName('');
    setIdCardBackUrl('');
    setIdCardBackName('');
    setHasInvoice(false);
    setIsPaidFromAdvance(false);
    setLinkedAdvanceId(openAdvances[0]?.id ?? '');
    setDraftRestored(false);
  };

  const handleUploadCccd = async (
    side: 'front' | 'back',
    file?: File | null
  ) => {
    if (!file) return;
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!partnerName.trim()) {
      setErrorMsg('Vui lòng nhập Tên Tổ thợ hoặc Cửa hàng vật tư.');
      return;
    }
    if (!workScope.trim()) {
      setErrorMsg('Vui lòng nhập hạng mục công việc / vật tư cần thanh toán.');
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
    if (isPaidFromAdvance && !linkedAdvanceId) {
      setErrorMsg(
        'Vui lòng chọn Khoản Tạm ứng công trường đã giải ngân để liên kết hoàn ứng.'
      );
      return;
    }

    setSaving(true);
    const res = await onSubmit({
      targetType,
      partnerName: partnerName.trim(),
      workScope: workScope.trim(),
      amount: Math.round(amount),
      phone: phone.trim(),
      idCardNumber: idCardNumber.trim(),
      idCardFrontUrl,
      idCardFrontName,
      idCardBackUrl,
      idCardBackName,
      hasInvoice,
      isPaidFromAdvance,
      linkedAdvanceId: isPaidFromAdvance ? linkedAdvanceId : undefined,
    });
    setSaving(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể gửi đề xuất sang Purchasing.');
      return;
    }
    clearProjectFormDraft(draftKey);
    onClose();
  };

  return (
    <div
      data-testid="field-po-proposal-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Gửi Purchasing)"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-4">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 text-white px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold">
              Đề xuất thanh toán Tổ thợ / Vật tư ngoài (Gửi Purchasing)
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Purchasing sẽ kiểm tra hồ sơ CCCD &amp; nguồn chi để lập Đơn đặt hàng (PO) chuẩn cho dự án.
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
          {draftRestored && (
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
                <div className="font-bold">Tổ thợ / Nhân công</div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    targetType === 'LABOR' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  Nhân công thời vụ, tổ đội thi công hiện trường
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
                    targetType === 'SUPPLIER' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  Vật tư lẻ, điện nước, phụ kiện mua tại hiện trường
                </div>
              </button>
            </div>
          </div>

          {/* 2. Tên & Hạng mục */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                2. Tên {targetType === 'LABOR' ? 'Tổ thợ / Cá nhân' : 'Cửa hàng vật tư'} *
              </label>
              <input
                type="text"
                required
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                placeholder={
                  targetType === 'LABOR'
                    ? 'VD: Tổ thợ nề anh Hùng'
                    : 'VD: Cửa hàng VLXD Minh Phát'
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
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
                placeholder="VD: Trát tường khu vệ sinh tầng 2 hoặc Mua ống PVC, keo dán phát sinh"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              />
            </div>
          </div>

          {/* 4 & 5. SĐT + CCCD */}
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

          {/* 7. Lựa chọn Nguồn tiền thanh toán (BẮT BUỘC) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <label className="block font-bold text-slate-900">
              7. Nguồn tiền thanh toán *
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
                      Chọn Khoản Tạm ứng Công trường đang mở của dự án *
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
                  2. Nguồn tiền mới (Đẩy thẳng Purchasing làm PO &amp; ĐNTT)
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Đẩy trực tiếp sang Purchasing lập Đơn đặt hàng (PO), Hợp đồng (nếu có) và ĐNTT để Kế toán chi tiền mới.
                </div>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                uploadingSide !== null ||
                (isPaidFromAdvance && openAdvances.length === 0)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {saving
                  ? 'Đang gửi...'
                  : isPaidFromAdvance
                  ? 'Gửi PM duyệt trừ tạm ứng'
                  : 'Gửi thẳng Purchasing làm PO & ĐNTT'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
