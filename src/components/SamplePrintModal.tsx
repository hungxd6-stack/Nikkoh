import React from 'react';
import { Printer, X } from 'lucide-react';
import { Project } from '../types/nikkoh';
import { NikkohLogo } from './NikkohLogo';
import { formatDateVN } from '../utils/formatters';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../utils/companyInfo';

interface SamplePrintModalProps {
  project: Project;
  companyLogoUrl?: string;
  onClose: () => void;
}

export const SamplePrintModal: React.FC<SamplePrintModalProps> = ({
  project,
  companyLogoUrl,
  onClose,
}) => {
  const { sampleHeader, samples } = project;
  const codedCount = samples.length;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto print:p-0 print:bg-white print:static">
      <div className="bg-white rounded-xl w-full max-w-[1160px] max-h-[92vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet">
        {/* Toolbar (hidden when printing) */}
        <div className="no-print px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div>
            <p className="text-sm font-bold">
              Xem trước bản in chuẩn A4 Ngang (Landscape) — Danh sách Trình duyệt Mẫu
            </p>
            <p className="text-xs text-slate-300">
              Mã hồ sơ: {sampleHeader.docCode} · {sampleHeader.revision} · Chọn khổ giấy Landscape / Ngang khi xuất PDF
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>In / Lưu file PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng bản xem trước in"
              className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Landscape Content */}
        <div className="p-6 sm:p-8 overflow-y-auto bg-white text-slate-900 space-y-5 print:p-0 print:overflow-visible">
          {/* Header Block with Logo Top Right */}
          <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-4">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-slate-500">
                SAMPLE TRACKING &amp; APPROVAL LIST / DANH SÁCH TRÌNH DUYỆT MẪU VẬT TƯ
              </p>
              <h2 className="text-xl font-bold text-slate-900 mt-1">{project.name}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {project.code} · {project.location}
              </p>
            </div>

            <div className="text-right shrink-0">
              <NikkohLogo variant="dark" size="md" customLogoUrl={companyLogoUrl} />
              <p className="text-[11px] font-mono-tabular font-semibold text-slate-700 mt-1">
                {sampleHeader.docCode} · {sampleHeader.revision}
              </p>
            </div>
          </div>

          {/* Bilingual Metadata Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-[11px] border border-slate-300 rounded p-3 bg-slate-50/50">
            <div>
              <span className="text-slate-500 block">Khách hàng / Client:</span>
              <span className="font-semibold text-slate-900">{project.client}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Ngày phát hành / Issue date:</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatDateVN(sampleHeader.issueDate)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Đơn vị trình / Submitted by:</span>
              <span className="font-semibold text-slate-900">{COMPANY_LEGAL_NAME}</span>
              <span className="text-[10px] text-slate-600 block mt-0.5">
                {COMPANY_ADDRESS} · MST: {COMPANY_TAX_ID}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Tổng số mẫu có mã / Total coded:</span>
              <span className="font-mono-tabular font-bold text-slate-900">{codedCount} mẫu</span>
            </div>
            <div>
              <span className="text-slate-500 block">Đơn vị thiết kế / Designer:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.designer}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-slate-500 block">Bản vẽ căn cứ / Drawing basis:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.drawingBasis}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Người liên hệ / Contact:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.contactPerson}</span>
            </div>
          </div>

          {/* Bilingual Sample Table */}
          <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
            <thead>
              <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                <th className="p-2 border-r border-slate-300 w-10 text-center">STT<br />No.</th>
                <th className="p-2 border-r border-slate-300 w-20 text-center">Hình mẫu<br />Photo</th>
                <th className="p-2 border-r border-slate-300">Mã mẫu &amp; Lần trình<br />Code &amp; Rev.</th>
                <th className="p-2 border-r border-slate-300">Vật liệu / Quy cách<br />Material / Spec</th>
                <th className="p-2 border-r border-slate-300">Vị trí &amp; Bản vẽ<br />Location &amp; Ref</th>
                <th className="p-2 border-r border-slate-300">Ngày trình / Hạn<br />Submitted / Due</th>
                <th className="p-2 border-r border-slate-300">Trạng thái duyệt<br />Status</th>
                <th className="p-2 border-r border-slate-300">Ý kiến khách hàng<br />Client Feedback</th>
                <th className="p-2">Người duyệt &amp; Ngày<br />Approver &amp; Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {samples.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-slate-500">
                    Chưa có dữ liệu mẫu vật tư trình duyệt cho dự án này.
                  </td>
                </tr>
              ) : (
                samples.map((s, index) => (
                  <tr key={s.id} className="print-avoid-break">
                    <td className="p-2 border-r border-slate-300 text-center font-mono-tabular font-semibold">
                      {index + 1}
                    </td>
                    <td className="p-2 border-r border-slate-300 text-center">
                      {s.photoUrl ? (
                        <img
                          src={s.photoUrl}
                          alt={s.sampleCode}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 object-cover rounded border border-slate-200 mx-auto"
                        />
                      ) : (
                        <div
                          className="w-14 h-14 rounded border border-slate-300 mx-auto"
                          style={{ backgroundColor: s.swatchColor || '#E2E8F0' }}
                        />
                      )}
                    </td>
                    <td className="p-2 border-r border-slate-300 font-mono-tabular font-semibold">
                      {s.sampleCode}
                    </td>
                    <td className="p-2 border-r border-slate-300">{s.materialAndSpec}</td>
                    <td className="p-2 border-r border-slate-300">{s.locationAndDrawingRef}</td>
                    <td className="p-2 border-r border-slate-300 font-mono-tabular">
                      <div>Trình: {formatDateVN(s.submittedDate)}</div>
                      <div>Hạn: {formatDateVN(s.responseDueDate)}</div>
                    </td>
                    <td className="p-2 border-r border-slate-300 font-semibold">{s.status}</td>
                    <td className="p-2 border-r border-slate-300">{s.clientFeedback || '—'}</td>
                    <td className="p-2">
                      <div>{s.approverName || '—'}</div>
                      <div className="font-mono-tabular text-slate-500">
                        {formatDateVN(s.approvedDate)}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Signature Footer Blocks */}
          <div className="grid grid-cols-2 gap-12 pt-6 print-avoid-break">
            <div className="border border-slate-300 rounded p-4 text-center">
              <p className="text-xs font-bold text-slate-900">
                ĐƠN VỊ TRÌNH MẪU / SUBMITTED BY
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 font-medium">
                {COMPANY_LEGAL_NAME} (MST: {COMPANY_TAX_ID})
              </p>
              <div className="h-20" />
              <div className="border-t border-dashed border-slate-300 pt-2 text-[11px] text-slate-600 flex justify-between px-4">
                <span>Họ tên / Name: ...........................</span>
                <span>Ngày / Date: ..../..../202...</span>
              </div>
            </div>

            <div className="border border-slate-300 rounded p-4 text-center">
              <p className="text-xs font-bold text-slate-900">
                ĐẠI DIỆN KHÁCH HÀNG / CLIENT REPRESENTATIVE
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {project.client}
              </p>
              <div className="h-20" />
              <div className="border-t border-dashed border-slate-300 pt-2 text-[11px] text-slate-600 flex justify-between px-4">
                <span>Họ tên / Name: ...........................</span>
                <span>Ngày / Date: ..../..../202...</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
