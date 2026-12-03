import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Receipt, Upload, X } from 'lucide-react';
import {
  ExpenseCategory,
  OtherExpenseAttachment,
  OtherExpenseFlowType,
  Project,
  UserAccount,
} from '../types/nikkoh';
import { CreateThreeFlowExpensePayload } from '../utils/otherExpenses';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { CurrencyInput } from './CurrencyInput';

interface QuickOtherExpenseModalProps {
  project: Project;
  currentUser: UserAccount;
  onClose: () => void;
  onSubmit: (
    payload: CreateThreeFlowExpensePayload
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Chi phí khác',
  'Vật tư hoàn thiện',
  'Chi phí quản lý',
  'Nhân công công trường',
  'Chi phí ngoại giao',
  'Phát sinh thầu phụ',
];

export const QuickOtherExpenseModal: React.FC<QuickOtherExpenseModalProps> = ({
  project,
  currentUser,
  onClose,
  onSubmit,
}) => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [flowType, setFlowType] = useState<OtherExpenseFlowType>('PERSONAL_REIMBURSEMENT');
  const [category, setCategory] = useState<ExpenseCategory>('Chi phí khác');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayIso);
  const [preTaxAmount, setPreTaxAmount] = useState<number>(0);
  const [vatPercent, setVatPercent] = useState<number>(0);
  const [recipientName, setRecipientName] = useState(currentUser.name);
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [note, setNote] = useState('');
  const [attachments, setAttachments] = useState<OtherExpenseAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleUploadReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErrorMsg('');
    try {
      const uploaded = await uploadFileToNikkohStorage(file, 'expenses', project.id);
      if (!uploaded.ok || !uploaded.publicUrl) {
        setErrorMsg(uploaded.error || 'Không tải được ảnh hóa đơn/chứng từ. Vui lòng thử lại.');
        return;
      }
      setAttachments((prev) => [
        ...prev,
        {
          id: `att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name: uploaded.fileName || file.name,
          url: uploaded.publicUrl!,
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
          kind: 'RECEIPT',
        },
      ]);
    } catch {
      setErrorMsg('Không tải được ảnh hóa đơn/chứng từ. Vui lòng thử lại.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!description.trim()) {
      setErrorMsg('Vui lòng nhập nội dung chi phí ngoài / hoàn ứng.');
      return;
    }
    if (preTaxAmount <= 0) {
      setErrorMsg('Số tiền đề xuất phải lớn hơn 0 VNĐ.');
      return;
    }
    setSaving(true);
    const res = await onSubmit({
      category,
      description: description.trim(),
      date,
      preTaxAmount,
      vatPercent,
      tncnPercent: 0,
      flowType,
      recipientName: recipientName.trim() || currentUser.name,
      bankAccountNumber: bankAccountNumber.trim() || undefined,
      bankName: bankName.trim() || undefined,
      note: note.trim() || undefined,
      receiptAttachments: attachments,
    });
    setSaving(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Không thể gửi đề xuất chi phí ngoài.');
      return;
    }
    onClose();
  };

  const modal = (
    <div className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={(e) => void handleSave(e)}
        data-testid="quick-other-expense-modal"
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold">Đề xuất Chi phí ngoài / Hoàn ứng</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700 font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Hình thức đề xuất *</label>
              <select
                value={flowType}
                onChange={(e) => setFlowType(e.target.value as OtherExpenseFlowType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="PERSONAL_REIMBURSEMENT">Hoàn ứng (Cá nhân đã tự chi)</option>
                <option value="NEW_ADVANCE">Xin chi mới / Tạm ứng</option>
                <option value="COMPANY_PREPAID">Công ty đã chi trước</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nhóm chi phí *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nội dung chi phí / Khoản mua ngoài *
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="VD: Mua vật tư phụ công trường, phí gửi xe/vận chuyển..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Số tiền trước thuế *</label>
              <CurrencyInput
                value={preTaxAmount}
                onChangeValue={setPreTaxAmount}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular font-bold"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">VAT (%)</label>
              <input
                type="number"
                min={0}
                max={30}
                value={vatPercent}
                onChange={(e) => setVatPercent(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ngày phát sinh *</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Người nhận tiền</label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Số tài khoản</label>
              <input
                type="text"
                value={bankAccountNumber}
                onChange={(e) => setBankAccountNumber(e.target.value)}
                placeholder="Số TK nhận tiền..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Ngân hàng</label>
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="VD: Vietcombank"
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Ghi chú &amp; Chứng từ đính kèm</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú thêm (nếu có)..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 mb-2"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading ? 'Đang tải...' : 'Đính kèm hóa đơn / ảnh'}</span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => void handleUploadReceipt(e)}
                  className="hidden"
                />
              </label>
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium"
                >
                  {att.name}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving || uploading}
            data-testid="quick-other-expense-submit-btn"
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Đang gửi...' : 'Gửi đề xuất Chi phí ngoài'}
          </button>
        </div>
      </form>
    </div>
  );

  return createPortal(modal, document.body);
};
