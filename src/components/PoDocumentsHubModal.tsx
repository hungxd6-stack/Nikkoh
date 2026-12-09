import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  FileSignature,
  FileText,
  Lock,
  Pencil,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { PaymentRequest, PurchaseOrder } from '../types/nikkoh';
import { formatDateVN, formatVND } from '../utils/formatters';
import {
  computePoFinancials,
  formatPoDisplayNumber,
  getContractTemplateType,
  getEffectiveContractReviewStatus,
  getPartnerTypeLabel,
} from '../utils/purchaseOrders';

interface PoDocumentsHubModalProps {
  po: PurchaseOrder;
  paymentRequests: PaymentRequest[];
  canManage: boolean;
  canDelete: boolean;
  onClose: () => void;
  onOpenPoPdf: () => void;
  onOpenContract: () => void;
  onOpenDntt: (installmentId: string) => void;
  onEditPo: () => void;
  onDeletePo: () => Promise<void> | void;
}

export const PoDocumentsHubModal: React.FC<PoDocumentsHubModalProps> = ({
  po,
  paymentRequests,
  canManage,
  canDelete,
  onClose,
  onOpenPoPdf,
  onOpenContract,
  onOpenDntt,
  onEditPo,
  onDeletePo,
}) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const fin = computePoFinancials(po);
  const poDisplay = formatPoDisplayNumber(po.poNumber, po.revision);
  const contractCode =
    getContractTemplateType(po.partnerType) === 'HDGKTG' ? 'HĐGKTG' : 'HĐTC';
  const contractRevStatus = getEffectiveContractReviewStatus(po);

  const modalContent = (
    <div
      data-testid="po-documents-hub-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ chứng từ PO ${poDisplay}`}
      className="fixed inset-0 z-[80] bg-slate-900/60 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 font-mono-tabular">
              {poDisplay} · {getPartnerTypeLabel(po.partnerType)} · {formatDateVN(po.poDate)}
            </div>
            <h3 className="text-base font-bold text-slate-900 truncate mt-0.5">
              {po.partnerName}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{po.workScope}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại chứng từ"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: 3 Document Sections */}
        <div className="p-5 space-y-3 text-xs max-h-[70vh] overflow-y-auto">
          {/* 1. PO PDF */}
          <div className="rounded-lg border border-slate-200 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-slate-900">1. Đơn đặt hàng (PO)</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Giá trị sau VAT:{' '}
                <span className="font-mono-tabular font-bold text-slate-800">
                  {formatVND(fin.totalAmount)}
                </span>{' '}
                · {po.status === 'COMPLETED' ? 'Đã hoàn thành' : 'Bản nháp'}
              </div>
            </div>
            <button
              type="button"
              data-testid="hub-open-po-pdf"
              onClick={onOpenPoPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Xem &amp; In PO PDF</span>
            </button>
          </div>

          {/* 2. Linked Contract (Times New Roman PDF) */}
          <div className="rounded-lg border border-slate-200 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-slate-900">
                2. Hợp đồng ({contractCode})
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {!fin.needsContract ? (
                  'PO ≤ 5.000.000 ₫ — Không bắt buộc lập hợp đồng'
                ) : contractRevStatus === 'APPROVED_FOR_PRINT' ? (
                  <span className="text-emerald-700 font-semibold">
                    Kế toán đã duyệt in PDF (Times New Roman chuẩn, không highlight)
                  </span>
                ) : contractRevStatus === 'PENDING_ACCOUNTANT' ? (
                  <span className="text-amber-700 font-semibold">
                    Chờ Kế toán rà soát &amp; duyệt in PDF
                  </span>
                ) : contractRevStatus === 'RETURNED_TO_PURCHASING' ? (
                  <span className="text-rose-700 font-semibold">
                    Kế toán trả lại: {po.contractReturnedReason || 'Cần chỉnh sửa'}
                  </span>
                ) : (
                  'Bản nháp — Chưa hoàn tất gửi Kế toán'
                )}
              </div>
            </div>
            {fin.needsContract && (
              <button
                type="button"
                data-testid="hub-open-contract"
                onClick={onOpenContract}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSignature className="w-3.5 h-3.5" />
                <span>Xem {contractCode}</span>
              </button>
            )}
          </div>

          {/* 3. Payment Requests (ĐNTT) */}
          <div className="rounded-lg border border-slate-200 p-3.5 space-y-2.5">
            <div className="font-bold text-slate-900">
              3. Phiếu Đề nghị Thanh toán (ĐNTT)
            </div>
            {po.isPaidFromAdvance ? (
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-800">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Đã thanh toán bằng nguồn Tạm ứng — Không lập ĐNTT</span>
              </div>
            ) : fin.installments.length === 0 ? (
              <p className="text-[11px] text-slate-500">Chưa có đợt thanh toán.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {fin.installments.map((inst, idx) => {
                  const pr = paymentRequests.find(
                    (r) => r.poId === po.id && r.installmentId === inst.id
                  );
                  const isPaid = inst.isPaid || pr?.status === 'PAID';
                  const isApprovedWaitingPay =
                    pr?.status === 'APPROVED_WAITING_PAYMENT' ||
                    Boolean(pr?.directorApproval && !isPaid);
                  const isPending = pr?.status === 'COMPLETED' || isApprovedWaitingPay;
                  return (
                    <div
                      key={inst.id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {inst.label || `Đợt ${idx + 1}`}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {formatVND(pr?.actualPaymentAmount ?? inst.computedAmount)}
                          {po.partnerType === 'LABOR' && pr?.isLaborTncnContract
                            ? ' (Thực trả Net)'
                            : ''}{' '}
                          ·{' '}
                          <span
                            className={
                              isPaid
                                ? 'text-emerald-700 font-sans font-semibold'
                                : isPending
                                ? 'text-amber-700 font-sans font-semibold'
                                : 'text-slate-500 font-sans'
                            }
                          >
                            {isPaid
                              ? 'Đã thanh toán'
                              : isApprovedWaitingPay
                              ? 'APPROVED · Chờ Kế toán đi tiền'
                              : isPending
                              ? 'Chờ Giám đốc duyệt'
                              : 'Bản nháp'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`hub-open-dntt-${inst.id}`}
                        onClick={() => onOpenDntt(inst.id)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                          isPaid
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : isPending
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        {isPaid ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <FileText className="w-3.5 h-3.5" />
                        )}
                        <span>{isPending ? 'Mở ĐNTT / Đi tiền' : 'Mở ĐNTT'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer: Edit / Delete PO for authorized users */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {canManage && (
              <button
                type="button"
                data-testid="hub-edit-po-btn"
                onClick={onEditPo}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Sửa PO</span>
              </button>
            )}
            {canDelete &&
              (confirmingDelete ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="hub-confirm-delete-po-btn"
                    onClick={() => void onDeletePo()}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    Xác nhận xóa PO
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs font-semibold cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="hub-delete-po-btn"
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa PO</span>
                </button>
              ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
