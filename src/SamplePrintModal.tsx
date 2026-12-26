import React from 'react';
import { Printer, X } from 'lucide-react';
import { Project } from '../types/nikkoh';
import { NikkohLogo } from './NikkohLogo';
import { MaterialApprovalCell } from './MaterialApprovalCell';
import { formatDateVN } from '../utils/formatters';
import {
  normalizeMaterialCategory,
  resolveSampleDecision,
} from '../utils/materialsApproval';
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
  const { sampleHeader } = project;
  const materials = project.materials ?? [];
  const samples = project.samples ?? [];
  const totalItemsCount = materials.length + samples.length;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xem trước bản in Bảng Trình Duyệt Vật Liệu A4 Ngang"
      data-testid="material-submittal-print-modal"
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto print:p-0 print:bg-white print:static"
    >
      <style>{`@media print { @page { size: A4 landscape; margin: 10mm; } }`}</style>
      <div className="bg-white rounded-xl w-full max-w-[1200px] max-h-[92vh] flex flex-col overflow-hidden shadow-2xl print-only-sheet">
        {/* Toolbar (hidden when printing) */}
        <div className="no-print px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div>
            <p className="text-sm font-bold">
              Xem trước bản in chuẩn A4 Ngang (Landscape) — Bảng Trình Duyệt Vật Liệu (Material Submittal Schedule)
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
                MATERIAL SUBMITTAL SCHEDULE &amp; SAMPLE APPROVAL LIST / BẢNG TRÌNH DUYỆT VẬT LIỆU &amp; MẪU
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
              <span className="text-slate-500 block">Tổng hạng mục / Total items:</span>
              <span className="font-mono-tabular font-bold text-slate-900">
                {materials.length} vật liệu · {samples.length} mẫu ({totalItemsCount})
              </span>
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

          {/* Section I: Finishing Materials — Material Submittal Schedule */}
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
              I. Bảng Trình Duyệt Vật Liệu Hoàn Thiện / Material Submittal Schedule ({materials.length})
            </h3>
            <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
              <thead>
                <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                  <th className="p-2 border-r border-slate-300 w-10 text-center">STT<br />No.</th>
                  <th className="p-2 border-r border-slate-300 w-24">Mã VL &amp; Nhóm<br />Code / Group</th>
                  <th className="p-2 border-r border-slate-300 w-20 text-center">Hình mẫu<br />Swatch</th>
                  <th className="p-2 border-r border-slate-300">Tên vật liệu &amp; Quy cách<br />Material / Spec</th>
                  <th className="p-2 border-r border-slate-300">Hãng SX / NCC<br />Supplier &amp; Ref</th>
                  <th className="p-2 border-r border-slate-300">Khu vực &amp; Bản vẽ<br />Location &amp; Notes</th>
                  <th className="p-2 border-r border-slate-300 w-36">
                    Tình trạng Phê duyệt<br />Approval Status
                  </th>
                  <th className="p-2 w-28">Người duyệt &amp; Ngày<br />Approver &amp; Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {materials.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-5 text-center text-slate-500">
                      Chưa có dữ liệu vật liệu hoàn thiện cho dự án này.
                    </td>
                  </tr>
                ) : (
                  materials.map((m, index) => (
                    <tr key={m.id} className="print-avoid-break">
                      <td className="p-2 border-r border-slate-300 text-center font-mono-tabular font-semibold align-top">
                        {index + 1}
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">
                        <div className="font-mono-tabular font-bold text-slate-900">{m.code}</div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          {normalizeMaterialCategory(m.category)}
                        </div>
                      </td>
                      <td className="p-2 border-r border-slate-300 text-center align-top">
                        {m.photoUrl ? (
                          <img
                            src={m.photoUrl}
                            alt={m.code}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 object-cover rounded border border-slate-200 mx-auto"
                          />
                        ) : (
                          <div
                            className="w-12 h-12 rounded border border-slate-300 mx-auto"
                            style={{ backgroundColor: m.swatchColor || '#CBD5E1' }}
                          />
                        )}
                        {m.colorCode && (
                          <div className="font-mono-tabular text-[9.5px] text-slate-600 mt-1">
                            {m.colorCode}
                          </div>
                        )}
                      </td>
                      <td className="p-2 border-r border-slate-300 font-semibold text-slate-900 align-top">
                        {m.nameAndSpec}
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">
                        {m.manufacturerAndDrawingCode}
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">
                        <div className="font-medium text-slate-800">{m.areaAndLocation}</div>
                        {m.drawingRefAndNotes && (
                          <div className="text-[10px] text-slate-600 mt-0.5">{m.drawingRefAndNotes}</div>
                        )}
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">
                        <MaterialApprovalCell
                          itemId={`print-mat-${m.id}`}
                          itemCode={m.code}
                          decision={m.approvalStatus}
                          approvedDate={m.approvedDate}
                          printMode={true}
                        />
                      </td>
                      <td className="p-2 align-top">
                        <div className="font-medium text-slate-800">{m.approvedByName || '—'}</div>
                        <div className="font-mono-tabular text-[10px] text-slate-500">
                          {formatDateVN(m.approvedDate)}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Section II: Sample Tracking & Approval List (rendered when samples exist) */}
          {samples.length > 0 && (
            <div className="space-y-2 pt-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                II. Danh Sách Trình Duyệt Mẫu Vật Tư / Sample Tracking &amp; Approval List ({samples.length})
              </h3>
              <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                    <th className="p-2 border-r border-slate-300 w-10 text-center">STT<br />No.</th>
                    <th className="p-2 border-r border-slate-300 w-20 text-center">Hình mẫu<br />Photo</th>
                    <th className="p-2 border-r border-slate-300">Mã mẫu &amp; Lần trình<br />Code &amp; Rev.</th>
                    <th className="p-2 border-r border-slate-300">Vật liệu / Quy cách<br />Material / Spec</th>
                    <th className="p-2 border-r border-slate-300">Vị trí &amp; Bản vẽ<br />Location &amp; Ref</th>
                    <th className="p-2 border-r border-slate-300">Ngày trình / Hạn<br />Submitted / Due</th>
                    <th className="p-2 border-r border-slate-300 w-36">
                      Tình trạng Phê duyệt<br />Approval Status
                    </th>
                    <th className="p-2 border-r border-slate-300">Ý kiến khách hàng<br />Client Feedback</th>
                    <th className="p-2">Người duyệt &amp; Ngày<br />Approver &amp; Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {samples.map((s, index) => (
                    <tr key={s.id} className="print-avoid-break">
                      <td className="p-2 border-r border-slate-300 text-center font-mono-tabular font-semibold align-top">
                        {index + 1}
                      </td>
                      <td className="p-2 border-r border-slate-300 text-center align-top">
                        {s.photoUrl ? (
                          <img
                            src={s.photoUrl}
                            alt={s.sampleCode}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 object-cover rounded border border-slate-200 mx-auto"
                          />
                        ) : (
                          <div
                            className="w-12 h-12 rounded border border-slate-300 mx-auto"
                            style={{ backgroundColor: s.swatchColor || '#E2E8F0' }}
                          />
                        )}
                      </td>
                      <td className="p-2 border-r border-slate-300 font-mono-tabular font-semibold align-top">
                        {s.sampleCode}
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">{s.materialAndSpec}</td>
                      <td className="p-2 border-r border-slate-300 align-top">{s.locationAndDrawingRef}</td>
                      <td className="p-2 border-r border-slate-300 font-mono-tabular align-top">
                        <div>Trình: {formatDateVN(s.submittedDate)}</div>
                        <div>Hạn: {formatDateVN(s.responseDueDate)}</div>
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">
                        <MaterialApprovalCell
                          itemId={`print-smp-${s.id}`}
                          itemCode={s.sampleCode}
                          decision={resolveSampleDecision(s)}
                          approvedDate={s.approvedDate}
                          printMode={true}
                        />
                      </td>
                      <td className="p-2 border-r border-slate-300 align-top">{s.clientFeedback || '—'}</td>
                      <td className="p-2 align-top">
                        <div>{s.approverName || '—'}</div>
                        <div className="font-mono-tabular text-slate-500">
                          {formatDateVN(s.approvedDate)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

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
