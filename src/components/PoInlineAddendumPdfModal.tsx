import React from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, FileDown, Printer, X } from 'lucide-react';
import {
  PoInlineAddendum,
  Project,
  PurchaseOrder,
  UserAccount,
} from '../types/nikkoh';
import { formatVND } from '../utils/formatters';
import { computePoFinancials, formatPoDisplayNumber } from '../utils/purchaseOrders';
import { numberToVietnameseWords } from '../utils/vietnameseNumberWords';
import { FieldAuditTriangleBadge } from './FieldAuditTriangleBadge';
import { COMPANY_LEGAL_NAME } from '../utils/companyInfo';

interface PoInlineAddendumPdfModalProps {
  project: Project;
  rootPo: PurchaseOrder;
  addendum: PoInlineAddendum;
  users?: UserAccount[];
  companyLogoUrl?: string;
  onClose: () => void;
}

function formatDateVn(iso?: string): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return iso;
}

export const PoInlineAddendumPdfModal: React.FC<PoInlineAddendumPdfModalProps> = ({
  project,
  rootPo,
  addendum,
  users = [],
  companyLogoUrl,
  onClose,
}) => {
  const fin = computePoFinancials(rootPo);
  const rootDisplay = formatPoDisplayNumber(rootPo.poNumber, rootPo.revision);
  const isLabor = rootPo.partnerType === 'LABOR';
  const isApproved = addendum.status === 'APPROVED' && Boolean(addendum.directorApproval);
  const getAddFieldLogs = (key: string) =>
    (addendum.editHistory ?? []).filter((l) => l.fieldKey === key);

  const resolveSignatureUrl = (
    stamp?: { userId?: string; signatureUrl?: string }
  ): string | undefined => {
    if (!stamp) return undefined;
    if (stamp.signatureUrl) return stamp.signatureUrl;
    if (stamp.userId) {
      return users.find((u) => u.id === stamp.userId)?.signatureUrl;
    }
    return undefined;
  };

  const requesterSigUrl = resolveSignatureUrl(addendum.requesterSignature);
  const directorSigUrl = resolveSignatureUrl(addendum.directorApproval);

  const absTotal = Math.abs(addendum.totalAmount);
  const amountPrefix = addendum.totalAmount < 0 ? 'Giảm trừ ' : '';
  const words = `${amountPrefix}${numberToVietnameseWords(absTotal)}`;

  const handlePrint = () => {
    const prevTitle = document.title;
    document.title = `${addendum.addendumPoNumber}_${rootPo.partnerName}`.replace(
      /[\\/:*?"<>|]/g,
      ''
    );
    window.print();
    window.setTimeout(() => {
      document.title = prevTitle;
    }, 600);
  };

  const content = (
    <div
      data-testid="inline-addendum-pdf-modal"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[105] bg-slate-900/75 flex flex-col overflow-hidden print:static print:bg-white print:block"
    >
      {/* Toolbar */}
      <div className="no-print bg-slate-900 text-white px-4 py-2.5 border-b border-slate-700 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-extrabold truncate">
            Bản in PO Phát sinh &amp; Phụ lục HĐ — {addendum.addendumPoNumber}
          </div>
          <div className="text-[11px] text-slate-300 truncate">
            PO gốc: {rootDisplay} · {rootPo.partnerName}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="inline-addendum-print-btn"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>In / Xuất PDF</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>Đóng</span>
          </button>
        </div>
      </div>

      {/* A4 Sheet */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:p-0 print:overflow-visible">
        <div className="relative bg-white max-w-[794px] mx-auto shadow-xl border border-slate-200 p-8 sm:p-10 text-slate-900 text-[12px] leading-relaxed print:shadow-none print:border-none print:max-w-none print:p-6">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4 mb-5">
            <div className="flex items-center gap-3">
              {companyLogoUrl && (
                <img
                  src={companyLogoUrl}
                  alt="Nikkoh Logo"
                  className="h-12 w-auto object-contain"
                />
              )}
              <div>
                <div className="text-sm font-black uppercase tracking-tight text-slate-900">
                  {COMPANY_LEGAL_NAME}
                </div>
                <div className="text-[11px] text-slate-600">
                  Dự án: <strong>{project.code} — {project.name}</strong>
                </div>
                <div className="text-[11px] text-slate-500">
                  Địa điểm: {project.location || '—'}
                </div>
              </div>
            </div>
            <div className="text-right text-[11px]">
              <div className="font-mono-tabular font-extrabold text-sm text-slate-900 inline-flex items-start justify-end">
                <span>{addendum.addendumPoNumber}</span>
                <FieldAuditTriangleBadge
                  logs={getAddFieldLogs('addendumPoNumber')}
                  users={users}
                  titleHint="Số PO Phát sinh"
                  className="ml-1 -mt-0.5"
                />
              </div>
              {addendum.contractAddendumNumber && (
                <div className="font-semibold text-slate-700 inline-flex items-start justify-end">
                  <span>{addendum.contractAddendumNumber}</span>
                  <FieldAuditTriangleBadge
                    logs={getAddFieldLogs('contractAddendumNumber')}
                    users={users}
                    titleHint="Số Phụ lục Hợp đồng"
                    className="ml-1 -mt-0.5"
                  />
                </div>
              )}
              <div className="text-slate-500">
                Ngày lập: {formatDateVn(addendum.createdDate)}
              </div>
            </div>
          </div>

          {/* Title */}
          <div className="text-center mb-5">
            <h1 className="text-lg font-black uppercase tracking-wide text-slate-900">
              ĐƠN ĐẶT HÀNG PHÁT SINH / PHỤ LỤC HỢP ĐỒNG
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              (Đính kèm &amp; điều chỉnh giá trị cho PO gốc{' '}
              <strong className="font-mono-tabular">{rootDisplay}</strong>
              {rootPo.contractNumber ? ` — HĐ số ${rootPo.contractNumber}` : ''})
            </p>
          </div>

          {/* Partner info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 mb-5 text-[11.5px]">
            <div>
              <div>
                <span className="text-slate-500">Nhà thầu / Đối tác:</span>{' '}
                <strong className="text-slate-900">{rootPo.partnerName}</strong>
              </div>
              <div>
                <span className="text-slate-500">
                  {isLabor ? 'Số CCCD:' : 'Mã số thuế:'}
                </span>{' '}
                <span className="font-mono-tabular font-semibold">
                  {(isLabor ? rootPo.partnerIdCard : rootPo.partnerTaxCode) || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Điện thoại:</span>{' '}
                <span className="font-mono-tabular">{rootPo.partnerMobile || '—'}</span>
              </div>
            </div>
            <div>
              <div>
                <span className="text-slate-500">Địa chỉ:</span>{' '}
                <span>{rootPo.partnerAddress || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Tài khoản nhận tiền:</span>{' '}
                <span className="font-mono-tabular font-semibold">
                  {rootPo.bankAccountNumber || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Ngân hàng:</span>{' '}
                <span>{rootPo.bankName || '—'}</span>
              </div>
            </div>
          </div>

          {/* Scope & Financial Table */}
          <table className="w-full border-collapse border border-slate-300 text-[12px] mb-4">
            <thead>
              <tr className="bg-slate-100 text-slate-700 font-bold">
                <th className="border border-slate-300 py-2 px-3 text-left w-10">STT</th>
                <th className="border border-slate-300 py-2 px-3 text-left">
                  Nội dung / Phạm vi công việc phát sinh
                </th>
                <th className="border border-slate-300 py-2 px-3 text-right w-32">
                  Giá trị trước thuế
                </th>
                <th className="border border-slate-300 py-2 px-3 text-right w-24">
                  {isLabor ? 'TNCN' : 'VAT'}
                </th>
                <th className="border border-slate-300 py-2 px-3 text-right w-36">
                  Thành tiền (VNĐ)
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 py-2.5 px-3 text-center">1</td>
                <td className="border border-slate-300 py-2.5 px-3 whitespace-pre-wrap">
                  <div className="font-semibold text-slate-900 inline-flex items-start">
                    <span>{addendum.workScope}</span>
                    <FieldAuditTriangleBadge
                      logs={getAddFieldLogs('workScope')}
                      users={users}
                      titleHint="Nội dung phát sinh"
                      className="ml-1 -mt-0.5"
                    />
                  </div>
                  {addendum.note && (
                    <div className="text-[11px] text-slate-500 mt-1 inline-flex items-start">
                      <span>Ghi chú: {addendum.note}</span>
                      <FieldAuditTriangleBadge
                        logs={getAddFieldLogs('note')}
                        users={users}
                        titleHint="Ghi chú phụ lục"
                        className="ml-1 -mt-0.5"
                      />
                    </div>
                  )}
                </td>
                <td className="border border-slate-300 py-2.5 px-3 text-right font-mono-tabular">
                  <span className="inline-flex items-start justify-end">
                    <span>
                      {addendum.preTaxAmount > 0 ? '+' : ''}
                      {formatVND(addendum.preTaxAmount)}
                    </span>
                    <FieldAuditTriangleBadge
                      logs={getAddFieldLogs('preTaxAmount')}
                      users={users}
                      titleHint={isLabor ? 'Giá trị thực trả Net' : 'Giá trị trước thuế'}
                      className="ml-1 -mt-0.5"
                    />
                  </span>
                </td>
                <td className="border border-slate-300 py-2.5 px-3 text-right font-mono-tabular">
                  <span className="inline-flex items-start justify-end">
                    <span>
                      {isLabor && addendum.isTncnExempt
                        ? 'Miễn (0%)'
                        : `${addendum.vatPercent}% (${formatVND(addendum.vatAmount)})`}
                    </span>
                    <FieldAuditTriangleBadge
                      logs={getAddFieldLogs('vatPercent')}
                      users={users}
                      titleHint={isLabor ? 'Thuế TNCN' : 'Thuế suất VAT'}
                      className="ml-1 -mt-0.5"
                    />
                  </span>
                </td>
                <td className="border border-slate-300 py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">
                  <span className="inline-flex items-start justify-end">
                    <span>
                      {addendum.totalAmount > 0 ? '+' : ''}
                      {formatVND(addendum.totalAmount)}
                    </span>
                    <FieldAuditTriangleBadge
                      logs={getAddFieldLogs('totalAmount')}
                      users={users}
                      titleHint="Tổng thành tiền phát sinh"
                      className="ml-1 -mt-0.5"
                    />
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          <div className="mb-5 text-[11.5px] space-y-1">
            <div>
              <strong>Bằng chữ:</strong> <em className="capitalize">{words}</em>.
            </div>
            <div className="p-2.5 rounded bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <span>
                Giá trị PO gốc: <strong className="font-mono-tabular">{formatVND(fin.totalAmount)}</strong>
              </span>
              <span>
                Phụ lục này:{' '}
                <strong className="font-mono-tabular">
                  {addendum.totalAmount > 0 ? '+' : ''}
                  {formatVND(addendum.totalAmount)}
                </strong>
              </span>
              <span>
                Tổng giá trị HĐ &amp; Phụ lục đã duyệt:{' '}
                <strong className="font-mono-tabular text-sky-900">
                  {formatVND(fin.combinedTotalAmount)}
                </strong>
              </span>
            </div>
          </div>

          {/* Signatures + Red APPROVED Stamp */}
          <div className="grid grid-cols-2 gap-6 pt-4 border-t border-slate-200 text-center">
            <div className="space-y-1">
              <div className="font-bold uppercase text-[11px] text-slate-700">
                BỘ PHẬN MUA HÀNG (PURCHASING)
              </div>
              <div className="text-[10px] text-slate-500">(Lập &amp; Xác nhận đề nghị)</div>
              <div className="h-20 flex items-center justify-center">
                {requesterSigUrl ? (
                  <img
                    src={requesterSigUrl}
                    alt="Chữ ký Purchasing"
                    className="max-h-16 max-w-[160px] object-contain"
                  />
                ) : addendum.requesterSignature ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px] font-bold">
                    <CheckCircle2 className="w-3 h-3" />
                    Đã xác nhận điện tử
                  </span>
                ) : (
                  <span className="text-[10px] italic text-slate-400">Chưa ký</span>
                )}
              </div>
              <div className="font-bold text-xs text-slate-900">
                {addendum.requesterSignature?.userName || addendum.createdByName || '—'}
              </div>
              {addendum.requesterSignature?.signedAt && (
                <div className="text-[10px] text-slate-500 font-mono-tabular">
                  Ngày ký: {formatDateVn(addendum.requesterSignature.signedAt)}
                </div>
              )}
            </div>

            <div className="space-y-1 relative">
              <div className="font-bold uppercase text-[11px] text-slate-700">
                BAN GIÁM ĐỐC PHÊ DUYỆT
              </div>
              <div className="text-[10px] text-slate-500">(Ký tên &amp; Đóng dấu APPROVED)</div>
              <div className="h-20 flex items-center justify-center relative">
                {directorSigUrl && (
                  <img
                    src={directorSigUrl}
                    alt="Chữ ký Giám đốc"
                    className="max-h-16 max-w-[160px] object-contain"
                  />
                )}
                {isApproved && (
                  <div className="inline-flex flex-col items-center justify-center border-2 border-red-600 text-red-600 px-3 py-1 rounded rotate-[-6deg] bg-red-50/70 shadow-xs ml-2">
                    <span className="text-xs font-black tracking-widest leading-none">
                      APPROVED
                    </span>
                    <span className="text-[9px] font-mono-tabular font-bold mt-0.5">
                      {formatDateVn(addendum.directorApproval?.signedAt)}
                    </span>
                  </div>
                )}
                {!isApproved && !directorSigUrl && (
                  <span className="text-[10px] italic text-slate-400">
                    {addendum.status === 'PENDING_DIRECTOR'
                      ? 'Đang chờ Giám đốc phê duyệt'
                      : 'Bản nháp'}
                  </span>
                )}
              </div>
              <div className="font-bold text-xs text-slate-900">
                {addendum.directorApproval?.userName || 'Giám đốc'}
              </div>
              {addendum.directorApproval?.signedAt && (
                <div className="text-[10px] text-slate-500 font-mono-tabular">
                  Duyệt ngày: {formatDateVn(addendum.directorApproval.signedAt)}
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
            <span>Nikkoh ERP — Hệ thống quản lý PO &amp; Phụ lục Hợp đồng</span>
            <span className="inline-flex items-center gap-1">
              <FileDown className="w-3 h-3" />
              {addendum.addendumPoNumber}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
