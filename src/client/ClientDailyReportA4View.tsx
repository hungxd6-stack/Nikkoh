import React, { useMemo, useRef, useState } from 'react';
import { Calendar, Download } from 'lucide-react';
import { Project, UserAccount } from '../../types/nikkoh';
import { DailyReportPrintableSheet } from '../DailyReportPrintableSheet';
import {
  buildDailyReportPdfFileName,
  formatDateSlashVN,
  generateDailyReportPdfFile,
  triggerFileDownload,
} from '../../utils/dailyReportPdf';

interface ClientDailyReportA4ViewProps {
  project: Project;
  users?: UserAccount[];
  companyLogoUrl?: string;
}

export const ClientDailyReportA4View: React.FC<ClientDailyReportA4ViewProps> = ({
  project,
  users = [],
  companyLogoUrl,
}) => {
  const sheetContainerRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const sortedReports = useMemo(() => {
    const list = Array.isArray(project.dailyReports) ? [...project.dailyReports] : [];
    return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [project.dailyReports]);

  const [selectedReportId, setSelectedReportId] = useState<string>(
    () => sortedReports[0]?.id ?? ''
  );

  const activeReport =
    sortedReports.find((r) => r.id === selectedReportId) ?? sortedReports[0];

  const handleDownloadPdf = async () => {
    if (!activeReport || !sheetContainerRef.current) return;
    setExporting(true);
    setExportError(null);
    try {
      const pageNodes = Array.from(
        sheetContainerRef.current.querySelectorAll<HTMLElement>('.daily-report-pdf-page')
      );
      const fileName = buildDailyReportPdfFileName(activeReport.date, project.code);
      const file = await generateDailyReportPdfFile(pageNodes, fileName);
      triggerFileDownload(file, fileName);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Không thể xuất file PDF Báo cáo Ngày (A4 Đứng).'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      data-testid="client-daily-report-a4-view"
      className="space-y-4"
    >
      {/* Minimalist Top Bar — Compact corner date selector + ONLY 1 button: Tải về PDF (A4 Đứng) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-3.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Báo cáo Ngày (Daily Report) — Khổ A4 Đứng (Fit-to-Page)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {project.code} · {sortedReports.length} báo cáo ngày đã lập
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sortedReports.length > 0 && activeReport && (
            <div className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <select
                data-testid="client-daily-report-date-select"
                aria-label="Chọn ngày báo cáo"
                value={activeReport.id}
                onChange={(e) => setSelectedReportId(e.target.value)}
                className="px-2.5 py-2 text-xs font-semibold font-mono-tabular border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900 cursor-pointer"
              >
                {sortedReports.map((rep) => (
                  <option key={rep.id} value={rep.id}>
                    {formatDateSlashVN(rep.date)} — {rep.reporterName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeReport && (
            <button
              type="button"
              data-testid="client-daily-report-download-pdf-btn"
              disabled={exporting}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2C334A] hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Đang xuất PDF...' : 'Tải về PDF (A4 Đứng)'}</span>
            </button>
          )}
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 font-medium"
        >
          {exportError}
        </div>
      )}

      {!activeReport ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Chưa có Báo cáo Ngày (Daily Report) nào được lập cho dự án này.
        </div>
      ) : (
        <div className="bg-slate-200/70 border border-slate-300 rounded-xl p-3 sm:p-5 overflow-x-auto">
          <div ref={sheetContainerRef} data-testid="client-daily-report-a4-sheet">
            <DailyReportPrintableSheet
              project={project}
              report={activeReport}
              users={users}
              companyLogoUrl={companyLogoUrl}
            />
          </div>
        </div>
      )}
    </div>
  );
};
