import React, { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import {
  MaterialApprovalDecision,
  Project,
  SampleApprovalStatus,
  UserAccount,
} from '../../types/nikkoh';
import { NikkohLogo } from '../NikkohLogo';
import { MaterialApprovalCell } from '../MaterialApprovalCell';
import { evaluateMaterialTiming } from '../../utils/calculations';
import { formatDateVN } from '../../utils/formatters';
import {
  canToggleMaterialApproval,
  decisionToSampleStatus,
  normalizeMaterialCategory,
  resolveSampleDecision,
} from '../../utils/materialsApproval';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../../utils/companyInfo';
import {
  exportAndDownloadClientPdf,
  sanitizePdfCode,
} from '../../utils/clientPdfExport';

interface ClientMaterialsA3ViewProps {
  project: Project;
  currentUser?: UserAccount;
  companyLogoUrl?: string;
  onUpdateMaterialApproval?: (
    projectId: string,
    materialId: string,
    decision: MaterialApprovalDecision | undefined
  ) => void;
  onUpdateSampleStatus?: (
    projectId: string,
    sampleId: string,
    status: SampleApprovalStatus,
    feedback?: string,
    approver?: string
  ) => void;
}

export const ClientMaterialsA3View: React.FC<ClientMaterialsA3ViewProps> = ({
  project,
  currentUser,
  companyLogoUrl,
  onUpdateMaterialApproval,
  onUpdateSampleStatus,
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const canApprove = Boolean(currentUser && canToggleMaterialApproval(currentUser));

  const materials = project.materials ?? [];
  const samples = project.samples ?? [];
  const sampleHeader = project.sampleHeader ?? {
    docCode: `${project.code}-SMP-001`,
    revision: 'Rev.01',
    issueDate: project.startDate,
    designer: 'Nikkoh Interior Studio',
    drawingBasis: 'Hồ sơ thiết kế thi công',
    contactPerson: '',
  };

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportAndDownloadClientPdf([sheetRef.current], {
        format: 'a3',
        orientation: 'portrait',
        fileName: `${sanitizePdfCode(project.code)}_Bang_Vat_Lieu_A3_Dung.pdf`,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Không thể tạo file PDF khổ A3 Đứng.'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      data-testid="client-materials-a3-view"
      className="space-y-4"
    >
      {/* Minimalist Top Bar — ONLY 1 action button: Tải về PDF (A3 Đứng) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-3.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Bảng Vật liệu &amp; Trình duyệt Mẫu — Bản chuẩn Khổ A3 Đứng (Fit-to-Page)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {project.code} · {materials.length} hạng mục vật liệu hoàn thiện · {samples.length} mẫu trình duyệt
          </p>
        </div>

        <button
          type="button"
          data-testid="client-materials-download-pdf-btn"
          disabled={exporting}
          onClick={() => void handleDownloadPdf()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2C334A] hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Download className="w-4 h-4" />
          <span>{exporting ? 'Đang xuất PDF...' : 'Tải về PDF (A3 Đứng)'}</span>
        </button>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 font-medium"
        >
          {exportError}
        </div>
      )}

      {/* Direct Full-Document A3 Portrait Preview Surface */}
      <div className="bg-slate-200/70 border border-slate-300 rounded-xl p-3 sm:p-5 overflow-x-auto">
        <div
          ref={sheetRef}
          data-testid="client-materials-a3-sheet"
          className="bg-white text-slate-900 mx-auto w-full min-w-[920px] max-w-[1060px] p-6 sm:p-8 shadow-sm border border-slate-300 space-y-5"
        >
          {/* Official Header */}
          <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-4">
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                FINISHING MATERIALS &amp; SAMPLE APPROVAL SCHEDULE · A3 PORTRAIT
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                BẢNG VẬT LIỆU HOÀN THIỆN &amp; DANH SÁCH TRÌNH DUYỆT MẪU
              </h1>
              <p className="text-xs text-slate-700">
                <strong className="font-mono-tabular text-slate-900">{project.code}</strong> · {project.name} ·{' '}
                {project.location}
              </p>
            </div>

            <div className="text-right shrink-0 space-y-1">
              <NikkohLogo variant="dark" size="md" customLogoUrl={companyLogoUrl} />
              <p className="text-[10.5px] font-mono-tabular font-bold text-slate-800">
                {sampleHeader.docCode} · {sampleHeader.revision}
              </p>
            </div>
          </div>

          {/* Metadata Strip */}
          <div className="grid grid-cols-4 gap-3 text-[10.5px] border border-slate-300 rounded bg-slate-50/60 p-3">
            <div>
              <span className="text-slate-500 block">Chủ đầu tư / Client:</span>
              <span className="font-bold text-slate-900">{project.client}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Ngày phát hành / Issue Date:</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatDateVN(sampleHeader.issueDate)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Đơn vị thiết kế / Designer:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.designer || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Đơn vị trình / Submitted by:</span>
              <span className="font-semibold text-slate-900">{COMPANY_LEGAL_NAME}</span>
              <span className="block text-[9.5px] text-slate-500">
                {COMPANY_ADDRESS} · MST: {COMPANY_TAX_ID}
              </span>
            </div>
            <div className="col-span-2">
              <span className="text-slate-500 block">Hồ sơ bản vẽ căn cứ / Drawing Basis:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.drawingBasis || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Người phụ trách / Contact:</span>
              <span className="font-semibold text-slate-900">{sampleHeader.contactPerson || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Quy mô hồ sơ:</span>
              <span className="font-mono-tabular font-bold text-slate-900">
                {materials.length} vật liệu · {samples.length} mẫu trình
              </span>
            </div>
          </div>

          {/* Section I: Finishing Materials Table (100% Fit-to-Page A3 Portrait) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between border-b border-slate-300 pb-1">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                I. Bảng Vật liệu Hoàn thiện ({materials.length} hạng mục)
              </h2>
            </div>

            <table className="w-full table-fixed text-left border-collapse border border-slate-300 text-[10px]">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '19%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '11%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 text-slate-800 border-b border-slate-300 font-bold">
                  <th className="p-1.5 border-r border-slate-300 text-center">STT</th>
                  <th className="p-1.5 border-r border-slate-300">Mã VL / Nhóm</th>
                  <th className="p-1.5 border-r border-slate-300">Hình mẫu / Màu</th>
                  <th className="p-1.5 border-r border-slate-300">Tên vật liệu &amp; Quy cách</th>
                  <th className="p-1.5 border-r border-slate-300">Hãng SX / NCC &amp; Mã BV</th>
                  <th className="p-1.5 border-r border-slate-300">Khu vực &amp; Vị trí</th>
                  <th className="p-1.5 border-r border-slate-300">Trang BV &amp; Ghi chú</th>
                  <th className="p-1.5 border-r border-slate-300">Tình trạng Phê duyệt (Approval)</th>
                  <th className="p-1.5">Tiến độ &amp; Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {materials.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-5 text-center text-slate-500">
                      Chưa có dữ liệu vật liệu hoàn thiện cho dự án này.
                    </td>
                  </tr>
                ) : (
                  materials.map((m, idx) => {
                    const timing = evaluateMaterialTiming(m);
                    return (
                      <tr key={m.id} className={timing.isLateOrAtRisk ? 'bg-rose-50/40' : ''}>
                        <td className="p-1.5 border-r border-slate-300 text-center font-mono-tabular font-semibold align-top">
                          {idx + 1}
                        </td>
                        <td className="p-1.5 border-r border-slate-300 align-top break-words">
                          <div className="font-mono-tabular font-bold text-slate-900">{m.code}</div>
                          <div className="text-[9px] text-slate-600 mt-0.5">
                            {normalizeMaterialCategory(m.category)}
                          </div>
                        </td>
                        <td className="p-1.5 border-r border-slate-300 align-top break-words">
                          <div className="flex flex-col items-center gap-1 text-center">
                            {m.photoUrl ? (
                              <img
                                src={m.photoUrl}
                                alt={m.code}
                                crossOrigin="anonymous"
                                referrerPolicy="no-referrer"
                                className="w-10 h-10 object-cover rounded border border-slate-200"
                              />
                            ) : (
                              <div
                                className="w-10 h-10 rounded border border-slate-300"
                                style={{ backgroundColor: m.swatchColor || '#CBD5E1' }}
                              />
                            )}
                            <span className="font-mono-tabular text-[9px] text-slate-700 break-all">
                              {m.colorCode || '—'}
                            </span>
                          </div>
                        </td>
                        <td className="p-1.5 border-r border-slate-300 font-semibold text-slate-900 align-top break-words">
                          {m.nameAndSpec}
                        </td>
                        <td className="p-1.5 border-r border-slate-300 text-slate-700 align-top break-words">
                          {m.manufacturerAndDrawingCode}
                        </td>
                        <td className="p-1.5 border-r border-slate-300 text-slate-700 align-top break-words">
                          {m.areaAndLocation}
                        </td>
                        <td className="p-1.5 border-r border-slate-300 text-slate-600 align-top break-words">
                          {m.drawingRefAndNotes || '—'}
                        </td>
                        <td className="p-1.5 border-r border-slate-300 align-top">
                          <MaterialApprovalCell
                            itemId={`client-mat-${m.id}`}
                            itemCode={m.code}
                            decision={m.approvalStatus}
                            approvedByName={m.approvedByName}
                            approvedDate={m.approvedDate}
                            canEdit={canApprove && Boolean(onUpdateMaterialApproval)}
                            compact={true}
                            onChangeDecision={(next) =>
                              onUpdateMaterialApproval?.(project.id, m.id, next)
                            }
                          />
                        </td>
                        <td className="p-1.5 align-top break-words space-y-0.5">
                          <div className="font-mono-tabular text-[9.5px] text-slate-600">
                            Đặt: {formatDateVN(m.orderDate)} (+{m.productionDays}d)
                          </div>
                          <div className="font-mono-tabular text-[9.5px] text-slate-900">
                            Cần tại CT: <strong>{formatDateVN(m.requiredOnSiteDate)}</strong>
                          </div>
                          <div className="font-bold text-slate-900">{m.status}</div>
                          {timing.isLateOrAtRisk && (
                            <div className="text-[9px] font-bold text-rose-700">
                              {timing.statusLabel}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Section II: Sample Tracking & Approval List */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between border-b border-slate-300 pb-1">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                II. Danh sách Trình duyệt Mẫu Vật tư ({samples.length} mẫu)
              </h2>
            </div>

            <table className="w-full table-fixed text-left border-collapse border border-slate-300 text-[10px]">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '20%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '9%' }} />
              </colgroup>
              <thead>
                <tr className="bg-slate-100 text-slate-800 border-b border-slate-300 font-bold">
                  <th className="p-1.5 border-r border-slate-300 text-center">STT</th>
                  <th className="p-1.5 border-r border-slate-300 text-center">Hình mẫu</th>
                  <th className="p-1.5 border-r border-slate-300">Mã mẫu &amp; Rev</th>
                  <th className="p-1.5 border-r border-slate-300">Vật liệu / Quy cách</th>
                  <th className="p-1.5 border-r border-slate-300">Vị trí &amp; Bản vẽ</th>
                  <th className="p-1.5 border-r border-slate-300">Trình / Hạn duyệt</th>
                  <th className="p-1.5 border-r border-slate-300">Trạng thái duyệt</th>
                  <th className="p-1.5 border-r border-slate-300">Ý kiến khách hàng</th>
                  <th className="p-1.5">Người duyệt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {samples.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-5 text-center text-slate-500">
                      Chưa có mẫu vật tư trình duyệt cho dự án này.
                    </td>
                  </tr>
                ) : (
                  samples.map((s, idx) => (
                    <tr key={s.id}>
                      <td className="p-1.5 border-r border-slate-300 text-center font-mono-tabular font-semibold align-top">
                        {idx + 1}
                      </td>
                      <td className="p-1.5 border-r border-slate-300 text-center align-top">
                        {s.photoUrl ? (
                          <img
                            src={s.photoUrl}
                            alt={s.sampleCode}
                            crossOrigin="anonymous"
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 object-cover rounded border border-slate-200 mx-auto"
                          />
                        ) : (
                          <div
                            className="w-10 h-10 rounded border border-slate-300 mx-auto"
                            style={{ backgroundColor: s.swatchColor || '#E2E8F0' }}
                          />
                        )}
                      </td>
                      <td className="p-1.5 border-r border-slate-300 font-mono-tabular font-semibold align-top break-words">
                        {s.sampleCode}
                      </td>
                      <td className="p-1.5 border-r border-slate-300 align-top break-words">
                        {s.materialAndSpec}
                      </td>
                      <td className="p-1.5 border-r border-slate-300 align-top break-words">
                        {s.locationAndDrawingRef}
                      </td>
                      <td className="p-1.5 border-r border-slate-300 font-mono-tabular text-[9.5px] align-top">
                        <div>Trình: {formatDateVN(s.submittedDate)}</div>
                        <div>Hạn: {formatDateVN(s.responseDueDate)}</div>
                      </td>
                      <td className="p-1.5 border-r border-slate-300 align-top">
                        <MaterialApprovalCell
                          itemId={`client-smp-${s.id}`}
                          itemCode={s.sampleCode}
                          decision={resolveSampleDecision(s)}
                          approvedByName={s.approverName}
                          approvedDate={s.approvedDate}
                          canEdit={canApprove && Boolean(onUpdateSampleStatus)}
                          compact={true}
                          onChangeDecision={(next) =>
                            onUpdateSampleStatus?.(
                              project.id,
                              s.id,
                              decisionToSampleStatus(next),
                              undefined,
                              currentUser?.name
                            )
                          }
                        />
                      </td>
                      <td className="p-1.5 border-r border-slate-300 align-top break-words">
                        {s.clientFeedback || '—'}
                      </td>
                      <td className="p-1.5 align-top break-words">
                        <div>{s.approverName || '—'}</div>
                        <div className="font-mono-tabular text-[9px] text-slate-500">
                          {formatDateVN(s.approvedDate)}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Signature Footer */}
          <div className="grid grid-cols-2 gap-10 pt-4">
            <div className="border border-slate-300 rounded p-3.5 text-center">
              <p className="text-[11px] font-bold text-slate-900">
                ĐƠN VỊ TRÌNH MẪU / SUBMITTED BY
              </p>
              <p className="text-[10px] text-slate-600 mt-0.5 font-medium">
                {COMPANY_LEGAL_NAME} (MST: {COMPANY_TAX_ID})
              </p>
              <div className="h-14" />
              <div className="border-t border-dashed border-slate-300 pt-1.5 text-[10px] text-slate-600 flex justify-between px-3">
                <span>Họ tên / Name: ........................</span>
                <span>Ngày / Date: ..../..../202...</span>
              </div>
            </div>

            <div className="border border-slate-300 rounded p-3.5 text-center">
              <p className="text-[11px] font-bold text-slate-900">
                ĐẠI DIỆN KHÁCH HÀNG / CLIENT REPRESENTATIVE
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">{project.client}</p>
              <div className="h-14" />
              <div className="border-t border-dashed border-slate-300 pt-1.5 text-[10px] text-slate-600 flex justify-between px-3">
                <span>Họ tên / Name: ........................</span>
                <span>Ngày / Date: ..../..../202...</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
