import React, { useRef, useState } from 'react';
import { Download, FileText, Loader2, Printer, X } from 'lucide-react';
import { Project, ProjectDefectItem, UserAccount } from '../types/nikkoh';
import { formatDateVN } from '../utils/formatters';
import {
  buildDefectListPdfFileName,
  computeDefectStats,
  getDefectStatusMeta,
} from '../utils/defectList';
import {
  generateDailyReportPdfFile,
  triggerFileDownload,
} from '../utils/dailyReportPdf';
import { NikkohPrintableLogo } from './NikkohLogo';

interface DefectListPdfModalProps {
  project: Project;
  defects: ProjectDefectItem[];
  users?: UserAccount[];
  companyLogoUrl?: string;
  onClose: () => void;
}

const FONT_SERIF = '"Times New Roman", Times, Georgia, serif';

function chunkItems<T>(items: T[], perPage: number): T[][] {
  if (items.length === 0) return [[]];
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) {
    pages.push(items.slice(i, i + perPage));
  }
  return pages;
}

export const DefectListPdfModal: React.FC<DefectListPdfModalProps> = ({
  project,
  defects,
  users = [],
  companyLogoUrl,
  onClose,
}) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportErr, setExportErr] = useState('');

  const todayIso = new Date().toISOString().slice(0, 10);
  const fileName = buildDefectListPdfFileName(project.code, todayIso);
  const stats = computeDefectStats(defects);
  const pmUser = project.leadPmId ? users.find((u) => u.id === project.leadPmId) : undefined;
  const pages = chunkItems(defects, 5);

  const handleDownloadPdf = async () => {
    const container = sheetRef.current;
    if (!container) return;
    const pageNodes = Array.from(
      container.querySelectorAll('.daily-report-pdf-page')
    ) as HTMLElement[];
    if (pageNodes.length === 0) return;

    setExportErr('');
    setIsExporting(true);
    try {
      const pdfFile = await generateDailyReportPdfFile(pageNodes, fileName);
      triggerFileDownload(pdfFile, fileName);
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : 'Không thể xuất file PDF Biên bản Defect.');
    } finally {
      setIsExporting(false);
    }
  };

  const pageBoxStyle: React.CSSProperties = {
    width: '794px',
    minHeight: '1123px',
    boxSizing: 'border-box',
    backgroundColor: '#ffffff',
    color: '#000000',
    padding: '26px 30px 24px 30px',
    fontFamily: FONT_SERIF,
    fontSize: '11px',
    lineHeight: 1.38,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    margin: '0 auto 16px auto',
    border: '1px solid #d1d5db',
  };

  const cellStyle: React.CSSProperties = {
    border: '1px solid #1f2937',
    padding: '5px 6px',
    verticalAlign: 'top',
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[95vh] flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5 bg-slate-900 text-white shrink-0">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-400" />
              <span>Biên bản Kiểm tra &amp; Khắc phục Lỗi tồn đọng (DEFECT LIST)</span>
            </h3>
            <p className="text-[11px] text-slate-300 font-mono-tabular mt-0.5">{fileName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 disabled:bg-slate-500 text-white text-xs font-semibold cursor-pointer"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isExporting ? 'Đang xuất PDF...' : 'Tải file PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>In trực tiếp</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {exportErr && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700">
            {exportErr}
          </div>
        )}

        <div className="flex-1 overflow-auto bg-slate-200 p-4">
          <div ref={sheetRef} className="overflow-x-auto">
            {pages.map((chunk, pageIdx) => {
              const isLastPage = pageIdx === pages.length - 1;
              return (
                <div
                  key={`def-page-${pageIdx}`}
                  className="daily-report-pdf-page"
                  style={pageBoxStyle}
                >
                  <div>
                    {/* Official Nikkoh Header */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingBottom: '8px',
                        borderBottom: '1.5px solid #8B2626',
                        marginBottom: '10px',
                      }}
                    >
                      <NikkohPrintableLogo width={74} customLogoUrl={companyLogoUrl} />
                      <div style={{ textAlign: 'right', fontSize: '10.5px', color: '#111827' }}>
                        <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#8B2626' }}>
                          CÔNG TY CỔ PHẦN XÂY DỰNG &amp; THƯƠNG MẠI NIKKOH
                        </div>
                        <div>Địa chỉ: Tầng 1, Số 125 Hoàng Văn Thái, Thanh Xuân, Hà Nội</div>
                        <div>Website: http://nikkoh.vn · Hotline: 0936 056 339</div>
                      </div>
                    </div>

                    {/* Title Banner */}
                    <div
                      style={{
                        backgroundColor: '#2C334A',
                        color: '#ffffff',
                        textAlign: 'center',
                        padding: '7px 10px',
                        fontWeight: 700,
                        fontSize: '14px',
                        letterSpacing: '0.5px',
                        marginBottom: '8px',
                      }}
                    >
                      BIÊN BẢN KIỂM TRA &amp; KHẮC PHỤC LỖI TỒN ĐỌNG (DEFECT LIST)
                    </div>

                    {/* Project Info Summary on Page 1 */}
                    {pageIdx === 0 && (
                      <table
                        style={{
                          width: '100%',
                          borderCollapse: 'collapse',
                          marginBottom: '10px',
                          fontSize: '10.5px',
                        }}
                      >
                        <tbody>
                          <tr>
                            <td style={{ ...cellStyle, width: '62%' }}>
                              <strong>Dự án: </strong>
                              {project.name} ({project.code})
                            </td>
                            <td style={{ ...cellStyle, width: '38%' }}>
                              <strong>Ngày lập biên bản: </strong>
                              {formatDateVN(todayIso)}
                            </td>
                          </tr>
                          <tr>
                            <td style={cellStyle}>
                              <strong>Chủ đầu tư: </strong>
                              {project.client} · <strong>Địa điểm: </strong>
                              {project.location}
                            </td>
                            <td style={cellStyle}>
                              <strong>PM phụ trách: </strong>
                              {pmUser?.name || '---'}
                            </td>
                          </tr>
                          <tr>
                            <td colSpan={2} style={{ ...cellStyle, backgroundColor: '#f8fafc' }}>
                              <strong>Thống kê tổng hợp: </strong>
                              Tổng cộng <strong>{stats.total}</strong> lỗi · Đang mở / Chờ sửa:{' '}
                              <strong style={{ color: '#9f1239' }}>{stats.openOrInProgress}</strong> ·
                              Đã sửa — Chờ Khách duyệt:{' '}
                              <strong style={{ color: '#92400e' }}>{stats.pendingReview}</strong> ·
                              Đã đóng / Đạt:{' '}
                              <strong style={{ color: '#065f46' }}>
                                {stats.closedApproved} ({stats.completionPercent}%)
                              </strong>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    )}

                    {/* Defect Table with Before/After Photos */}
                    <table
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        tableLayout: 'fixed',
                        fontSize: '10px',
                      }}
                    >
                      <thead>
                        <tr style={{ backgroundColor: '#e5e7eb' }}>
                          <th style={{ ...cellStyle, width: '11%', textAlign: 'center' }}>
                            Mã &amp; Khu vực
                          </th>
                          <th style={{ ...cellStyle, width: '25%', textAlign: 'left' }}>
                            Hạng mục &amp; Mô tả lỗi
                          </th>
                          <th style={{ ...cellStyle, width: '21%', textAlign: 'center' }}>
                            Ảnh hiện trạng (Trước)
                          </th>
                          <th style={{ ...cellStyle, width: '21%', textAlign: 'center' }}>
                            Ảnh sau khắc phục (Sau)
                          </th>
                          <th style={{ ...cellStyle, width: '22%', textAlign: 'left' }}>
                            Phụ trách, Hạn &amp; Trạng thái
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {chunk.length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              style={{ ...cellStyle, textAlign: 'center', padding: '18px' }}
                            >
                              Hiện chưa ghi nhận lỗi tồn đọng (Defect) nào cho dự án này.
                            </td>
                          </tr>
                        ) : (
                          chunk.map((item) => {
                            const st = getDefectStatusMeta(item.status);
                            const beforeUrl = item.beforePhotoUrls[0];
                            const afterUrl = item.afterPhotoUrls[0];
                            return (
                              <tr key={item.id}>
                                <td style={cellStyle}>
                                  <div style={{ fontWeight: 700, color: '#8B2626' }}>{item.code}</div>
                                  <div style={{ fontWeight: 600, marginTop: '2px' }}>{item.area}</div>
                                  <div style={{ fontSize: '9px', color: '#4b5563', marginTop: '2px' }}>
                                    Ưu tiên: {item.priority}
                                  </div>
                                </td>
                                <td style={cellStyle}>
                                  <div style={{ fontWeight: 700, color: '#111827' }}>
                                    [{item.category}]
                                  </div>
                                  <div style={{ marginTop: '2px', whiteSpace: 'pre-wrap' }}>
                                    {item.description}
                                  </div>
                                  {item.fixNote && (
                                    <div
                                      style={{
                                        marginTop: '4px',
                                        paddingTop: '3px',
                                        borderTop: '1px dotted #9ca3af',
                                        color: '#1e3a8a',
                                      }}
                                    >
                                      <strong>Xử lý: </strong>
                                      {item.fixNote}
                                    </div>
                                  )}
                                  {item.reviewNote && (
                                    <div style={{ marginTop: '2px', color: '#065f46' }}>
                                      <strong>Khách duyệt: </strong>
                                      {item.reviewNote}
                                    </div>
                                  )}
                                </td>
                                <td style={{ ...cellStyle, textAlign: 'center', padding: '4px' }}>
                                  {beforeUrl ? (
                                    <img
                                      src={beforeUrl}
                                      alt={`Trước ${item.code}`}
                                      crossOrigin="anonymous"
                                      referrerPolicy="no-referrer"
                                      style={{
                                        width: '100%',
                                        height: '110px',
                                        objectFit: 'cover',
                                        border: '1px solid #cbd5e1',
                                        display: 'block',
                                      }}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        height: '110px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: '#64748b',
                                        backgroundColor: '#f8fafc',
                                      }}
                                    >
                                      Không có ảnh
                                    </div>
                                  )}
                                </td>
                                <td style={{ ...cellStyle, textAlign: 'center', padding: '4px' }}>
                                  {afterUrl ? (
                                    <img
                                      src={afterUrl}
                                      alt={`Sau ${item.code}`}
                                      crossOrigin="anonymous"
                                      referrerPolicy="no-referrer"
                                      style={{
                                        width: '100%',
                                        height: '110px',
                                        objectFit: 'cover',
                                        border: '1px solid #cbd5e1',
                                        display: 'block',
                                      }}
                                    />
                                  ) : (
                                    <div
                                      style={{
                                        height: '110px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: '#64748b',
                                        backgroundColor: '#f8fafc',
                                      }}
                                    >
                                      Chưa có ảnh sau sửa
                                    </div>
                                  )}
                                </td>
                                <td style={cellStyle}>
                                  <div
                                    style={{
                                      display: 'inline-block',
                                      padding: '2px 5px',
                                      borderRadius: '4px',
                                      backgroundColor: st.hexBg,
                                      color: st.hexText,
                                      fontWeight: 700,
                                      fontSize: '9.5px',
                                      marginBottom: '4px',
                                    }}
                                  >
                                    {st.label}
                                  </div>
                                  {item.assignedSupervisorName && (
                                    <div>
                                      <strong>GS: </strong>
                                      {item.assignedSupervisorName}
                                    </div>
                                  )}
                                  {item.subcontractorName && (
                                    <div>
                                      <strong>Thầu phụ: </strong>
                                      {item.subcontractorName}
                                    </div>
                                  )}
                                  {item.dueDate && (
                                    <div>
                                      <strong>Hạn sửa: </strong>
                                      {formatDateVN(item.dueDate)}
                                    </div>
                                  )}
                                  {item.reviewedByName && (
                                    <div style={{ marginTop: '3px', color: '#065f46' }}>
                                      <strong>Xác nhận: </strong>
                                      {item.reviewedByName}
                                      {item.reviewedAt ? ` (${formatDateVN(item.reviewedAt)})` : ''}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>

                    {/* 3-Party Signature Block on Last Page */}
                    {isLastPage && (
                      <div
                        style={{
                          marginTop: '18px',
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr 1fr',
                          gap: '16px',
                          textAlign: 'center',
                          fontSize: '10.5px',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                            ĐẠI DIỆN NHÀ THẦU NIKKOH
                          </div>
                          <div style={{ fontStyle: 'italic', fontSize: '9.5px', color: '#4b5563' }}>
                            (Ký, ghi rõ họ tên)
                          </div>
                          <div style={{ height: '64px' }} />
                          <div style={{ fontWeight: 600 }}>{pmUser?.name || '____________________'}</div>
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                            TƯ VẤN GIÁM SÁT / BQL
                          </div>
                          <div style={{ fontStyle: 'italic', fontSize: '9.5px', color: '#4b5563' }}>
                            (Ký, ghi rõ họ tên)
                          </div>
                          <div style={{ height: '64px' }} />
                          <div style={{ fontWeight: 600 }}>____________________</div>
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>
                            ĐẠI DIỆN CHỦ ĐẦU TƯ
                          </div>
                          <div style={{ fontStyle: 'italic', fontSize: '9.5px', color: '#4b5563' }}>
                            (Ký, ghi rõ họ tên)
                          </div>
                          <div style={{ height: '64px' }} />
                          <div style={{ fontWeight: 600 }}>____________________</div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Footer */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '9.5px',
                      color: '#4b5563',
                      borderTop: '1px solid #e5e7eb',
                      paddingTop: '6px',
                    }}
                  >
                    <span>NIKKOH Construction &amp; Trade JSC — Defect / Snagging Report</span>
                    <span>
                      Trang {pageIdx + 1} / {pages.length}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
