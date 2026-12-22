import React, { useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Project, UserAccount } from '../../types/nikkoh';
import { NikkohLogo } from '../NikkohLogo';
import { formatDateVN } from '../../utils/formatters';
import {
  COMPANY_ADDRESS,
  COMPANY_LEGAL_NAME,
  COMPANY_TAX_ID,
} from '../../utils/companyInfo';
import { buildSchedulePdfReportData } from '../../utils/scheduleReport';
import { getLocalDateStr } from '../../utils/calculations';
import {
  exportAndDownloadClientPdf,
  sanitizePdfCode,
} from '../../utils/clientPdfExport';

interface ClientScheduleA3ViewProps {
  project: Project;
  users?: UserAccount[];
  companyLogoUrl?: string;
}

const GANTT_SVG_WIDTH = 660;
const ROW_HEIGHT_PX = 34;

function formatShortDDMM(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

export const ClientScheduleA3View: React.FC<ClientScheduleA3ViewProps> = ({
  project,
  users = [],
  companyLogoUrl,
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const todayStr = getLocalDateStr();

  const report = useMemo(
    () =>
      buildSchedulePdfReportData(
        project.scheduleTasks ?? [],
        project.startDate,
        project.endDate,
        todayStr,
        {
          ganttWidthPx: GANTT_SVG_WIDTH,
          rowHeightPx: ROW_HEIGHT_PX,
          maxTicks: 10,
        }
      ),
    [project.scheduleTasks, project.startDate, project.endDate, todayStr]
  );

  const directorUser = users.find((u) => u.id === project.directorId);
  const pmUser = users.find((u) => u.id === project.leadPmId);
  const supervisorUser = users.find(
    (u) => (project.teamMemberIds ?? []).includes(u.id) && u.role === 'SITE_SUPERVISOR'
  );

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportAndDownloadClientPdf([sheetRef.current], {
        format: 'a3',
        orientation: 'landscape',
        fileName: `${sanitizePdfCode(project.code)}_Tien_Do_Thi_Cong_A3_Ngang.pdf`,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Không thể tạo file PDF khổ A3 Ngang.'
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      data-testid="client-schedule-a3-view"
      className="space-y-4"
    >
      {/* Minimalist Top Bar — ONLY 1 action button: Tải về PDF (A3 Ngang) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-3.5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Tiến độ Thi công &amp; Biểu đồ Gantt — Bản chuẩn Khổ A3 Ngang (Fit-to-Page)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {project.code} · {report.metrics.totalTasks} hạng mục công việc · Hoàn thành thực tế {report.metrics.avgActualProgress}%
          </p>
        </div>

        <button
          type="button"
          data-testid="client-schedule-download-pdf-btn"
          disabled={exporting}
          onClick={() => void handleDownloadPdf()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2C334A] hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Download className="w-4 h-4" />
          <span>{exporting ? 'Đang xuất PDF...' : 'Tải về PDF (A3 Ngang)'}</span>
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

      {/* Direct Full-Document A3 Landscape Preview Surface */}
      <div className="bg-slate-200/70 border border-slate-300 rounded-xl p-3 sm:p-5 overflow-x-auto">
        <div
          ref={sheetRef}
          data-testid="client-schedule-a3-sheet"
          className="bg-white text-slate-900 mx-auto w-full min-w-[1040px] max-w-[1380px] p-6 sm:p-7 shadow-sm border border-slate-300 space-y-4"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-6 border-b-2 border-slate-900 pb-3.5">
            <div className="space-y-1">
              <NikkohLogo variant="dark" size="md" customLogoUrl={companyLogoUrl} />
              <p className="text-[11px] font-bold text-slate-800 pt-0.5">{COMPANY_LEGAL_NAME}</p>
              <p className="text-[10px] text-slate-600 leading-tight">
                {COMPANY_ADDRESS} · MST: {COMPANY_TAX_ID}
              </p>
            </div>

            <div className="text-right">
              <p className="text-[10px] font-bold tracking-widest uppercase text-amber-700">
                CONSTRUCTION PROGRESS REPORT · A3 LANDSCAPE
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight mt-0.5">
                BÁO CÁO TIẾN ĐỘ THI CÔNG &amp; BIỂU ĐỒ GANTT
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                Mã dự án:{' '}
                <strong className="font-mono-tabular text-slate-900">{project.code}</strong> · Ngày báo cáo:{' '}
                <strong className="font-mono-tabular text-slate-900">{formatDateVN(todayStr)}</strong>
              </p>
            </div>
          </div>

          {/* Metadata Strip */}
          <div className="grid grid-cols-4 gap-3 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div>
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Tên dự án</span>
              <span className="font-bold text-slate-900">{project.name}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Chủ đầu tư</span>
              <span className="font-semibold text-slate-900">{project.client}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Địa điểm thi công</span>
              <span className="font-semibold text-slate-900">{project.location}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                Thời gian kế hoạch HĐ
              </span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {formatDateVN(project.startDate)} — {formatDateVN(project.endDate)}
              </span>
            </div>
          </div>

          {/* 4-Metric KPI Bar */}
          <div className="grid grid-cols-4 gap-3">
            <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <p className="text-[10px] uppercase font-semibold text-slate-500">Tổng số đầu việc</p>
              <p className="text-lg font-extrabold font-mono-tabular text-slate-900 mt-0.5">
                {report.metrics.totalTasks}{' '}
                <span className="text-[11px] font-medium text-slate-500">hạng mục</span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <p className="text-[10px] uppercase font-semibold text-slate-500">
                % Kế hoạch (tính đến hôm nay)
              </p>
              <p className="text-lg font-extrabold font-mono-tabular text-slate-900 mt-0.5">
                {report.metrics.avgPlannedProgress}%
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <p className="text-[10px] uppercase font-semibold text-slate-500">% Thực tế hoàn thành</p>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span
                  className={`text-lg font-extrabold font-mono-tabular ${
                    report.metrics.variancePercent < 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {report.metrics.avgActualProgress}%
                </span>
                <span
                  className={`text-[10px] font-bold font-mono-tabular ${
                    report.metrics.variancePercent < 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  ({report.metrics.variancePercent >= 0 ? '+' : ''}
                  {report.metrics.variancePercent}% so với KH)
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
              <p className="text-[10px] uppercase font-semibold text-slate-500">Chậm tiến độ / Hoàn thành</p>
              <p className="text-lg font-extrabold font-mono-tabular mt-0.5">
                <span className={report.metrics.delayedTasksCount > 0 ? 'text-red-700' : 'text-slate-900'}>
                  {report.metrics.delayedTasksCount} chậm
                </span>
                <span className="text-slate-300 mx-1.5">/</span>
                <span className="text-emerald-700">{report.metrics.completedTasksCount} xong</span>
              </p>
            </div>
          </div>

          {/* Unified Task Table + SVG Gantt Chart + Jagged Progress Polyline */}
          <div className="rounded-lg border border-slate-300 overflow-hidden bg-white">
            <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <span className="font-bold uppercase tracking-wider text-slate-800">
                BIỂU ĐỒ GANTT &amp; ĐƯỜNG TIẾN ĐỘ RĂNG CƯA ({formatDateVN(report.timelineStart)} →{' '}
                {formatDateVN(report.timelineEnd)})
              </span>
              <div className="flex flex-wrap items-center gap-3 text-slate-700 font-medium">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3 h-2 rounded-xs bg-slate-200 border border-slate-400" />
                  Kế hoạch
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3 h-2 rounded-xs bg-emerald-700" />
                  Hoàn thành / Vượt
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3 h-2 rounded-xs bg-sky-600" />
                  Đang thi công
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3 h-2 rounded-xs bg-red-600" />
                  Chậm tiến độ
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block w-3.5 border-t-2 border-dashed border-amber-600" />
                  Hôm nay ({formatShortDDMM(todayStr)})
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-orange-700">
                  <span className="inline-block w-3.5 border-t-2 border-orange-600" />
                  Đường Tiến độ Răng cưa
                </span>
              </div>
            </div>

            {report.rows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Dự án chưa có dữ liệu đầu việc tiến độ để hiển thị biểu đồ Gantt.
              </div>
            ) : (
              <div className="grid grid-cols-[44%_56%] w-full">
                {/* Left Table */}
                <div className="border-r border-slate-300">
                  <div className="grid grid-cols-[32px_1fr_48px_48px_40px_74px] items-center h-[40px] bg-slate-50 border-b border-slate-300 text-[9.5px] font-bold uppercase text-slate-600 px-1.5">
                    <span className="text-center">STT</span>
                    <span className="px-1 truncate">Hạng mục công việc</span>
                    <span className="text-center">Bắt đầu</span>
                    <span className="text-center">Kết thúc</span>
                    <span className="text-right pr-1">% HT</span>
                    <span className="text-center">Trạng thái</span>
                  </div>

                  <div>
                    {report.rows.map((row, idx) => {
                      const statusTextClass =
                        row.status === 'COMPLETED' || row.status === 'AHEAD'
                          ? 'text-emerald-700'
                          : row.status === 'DELAYED'
                          ? 'text-red-700'
                          : row.status === 'NOT_STARTED'
                          ? 'text-slate-500'
                          : 'text-sky-700';

                      return (
                        <div
                          key={row.task.id}
                          style={{ height: `${ROW_HEIGHT_PX}px` }}
                          className={`grid grid-cols-[32px_1fr_48px_48px_40px_74px] items-center px-1.5 text-[10px] border-b border-slate-200 last:border-b-0 ${
                            idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                          }`}
                        >
                          <span className="text-center font-mono-tabular font-semibold text-slate-500">
                            {row.task.wbs || row.index}
                          </span>
                          <span className="px-1 font-semibold text-slate-900 truncate" title={row.task.name}>
                            {row.task.name}
                          </span>
                          <span className="text-center font-mono-tabular text-[9.5px] text-slate-600">
                            {formatShortDDMM(row.task.plannedStart)}
                          </span>
                          <span className="text-center font-mono-tabular text-[9.5px] text-slate-600">
                            {formatShortDDMM(row.task.plannedEnd)}
                          </span>
                          <span className="text-right pr-1 font-mono-tabular font-bold text-slate-900">
                            {row.actualProgress}%
                          </span>
                          <span className={`text-center text-[9.5px] font-bold whitespace-nowrap ${statusTextClass}`}>
                            {row.statusLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right Vector SVG Gantt */}
                <div className="min-w-0 bg-white">
                  <svg
                    viewBox={`0 0 ${GANTT_SVG_WIDTH} 40`}
                    width="100%"
                    height="40"
                    preserveAspectRatio="none"
                    className="block border-b border-slate-300 bg-slate-50"
                    aria-label="Thang thời gian biểu đồ Gantt"
                  >
                    {report.ticks.map((tick) => (
                      <g key={tick.date}>
                        <line x1={tick.x} y1={33} x2={tick.x} y2={40} stroke="#94a3b8" strokeWidth="1" />
                        <text
                          x={Math.min(GANTT_SVG_WIDTH - 28, Math.max(4, tick.x + 2))}
                          y={29}
                          fontSize="9"
                          fontFamily="JetBrains Mono, monospace"
                          fontWeight={tick.isMonthStart ? '700' : '600'}
                          fill={tick.isMonthStart ? '#0f172a' : '#475569'}
                        >
                          {tick.label}
                        </text>
                      </g>
                    ))}
                    {report.todayInRange && (
                      <g>
                        <line
                          x1={report.xToday}
                          y1={14}
                          x2={report.xToday}
                          y2={40}
                          stroke="#d97706"
                          strokeWidth="1.5"
                          strokeDasharray="3 2"
                        />
                        <rect
                          x={Math.max(2, Math.min(GANTT_SVG_WIDTH - 46, report.xToday - 22))}
                          y={2}
                          width={44}
                          height={12}
                          rx={2}
                          fill="#d97706"
                        />
                        <text
                          x={Math.max(24, Math.min(GANTT_SVG_WIDTH - 24, report.xToday))}
                          y={10.5}
                          textAnchor="middle"
                          fontSize="7.5"
                          fontWeight="700"
                          fill="#ffffff"
                        >
                          HÔM NAY
                        </text>
                      </g>
                    )}
                  </svg>

                  <svg
                    data-testid="client-schedule-gantt-svg"
                    viewBox={`0 0 ${GANTT_SVG_WIDTH} ${report.chartHeightPx}`}
                    width="100%"
                    height={report.chartHeightPx}
                    preserveAspectRatio="none"
                    className="block"
                    aria-label="Biểu đồ Gantt và Đường tiến độ răng cưa"
                  >
                    {report.rows.map((row, idx) => {
                      const yTop = idx * ROW_HEIGHT_PX;
                      return (
                        <g key={`bg-${row.task.id}`}>
                          <rect
                            x={0}
                            y={yTop}
                            width={GANTT_SVG_WIDTH}
                            height={ROW_HEIGHT_PX}
                            fill={idx % 2 === 1 ? '#f8fafc' : '#ffffff'}
                          />
                          {idx < report.rows.length - 1 && (
                            <line
                              x1={0}
                              y1={yTop + ROW_HEIGHT_PX}
                              x2={GANTT_SVG_WIDTH}
                              y2={yTop + ROW_HEIGHT_PX}
                              stroke="#e2e8f0"
                              strokeWidth="1"
                            />
                          )}
                        </g>
                      );
                    })}

                    {report.ticks.map((tick) => (
                      <line
                        key={`grid-${tick.date}`}
                        x1={tick.x}
                        y1={0}
                        x2={tick.x}
                        y2={report.chartHeightPx}
                        stroke="#f1f5f9"
                        strokeWidth="1"
                      />
                    ))}

                    {report.rows.map((row, idx) => {
                      const barY = idx * ROW_HEIGHT_PX + 8;
                      const barH = ROW_HEIGHT_PX - 16;
                      const fillColor =
                        row.status === 'COMPLETED' || row.status === 'AHEAD'
                          ? '#15803d'
                          : row.status === 'DELAYED'
                          ? '#dc2626'
                          : row.status === 'NOT_STARTED'
                          ? '#94a3b8'
                          : '#0284c7';
                      const plannedFill = row.status === 'DELAYED' ? '#fee2e2' : '#e2e8f0';
                      const plannedStroke = row.status === 'DELAYED' ? '#fca5a5' : '#cbd5e1';

                      return (
                        <g key={`bar-${row.task.id}`}>
                          <rect
                            x={row.xStart}
                            y={barY}
                            width={row.barWidth}
                            height={barH}
                            rx={3}
                            fill={plannedFill}
                            stroke={plannedStroke}
                            strokeWidth="0.9"
                          />
                          {row.actualFillWidth > 0 && (
                            <rect
                              x={row.xStart}
                              y={barY}
                              width={row.actualFillWidth}
                              height={barH}
                              rx={3}
                              fill={fillColor}
                            />
                          )}
                          {row.barWidth >= 34 && (() => {
                            const dotX = row.segment.xPoint;
                            const centerX = row.xStart + row.barWidth / 2;
                            let labelX = centerX;
                            let anchor: 'start' | 'middle' | 'end' = 'middle';
                            let labelFill = row.actualProgress >= 55 ? '#ffffff' : '#1e293b';

                            if (Math.abs(centerX - dotX) < 24) {
                              if (row.actualFillWidth >= 36 && Math.abs(row.xStart + 18 - dotX) >= 20) {
                                labelX = row.xStart + 8;
                                anchor = 'start';
                                labelFill = '#ffffff';
                              } else if (
                                row.barWidth - row.actualFillWidth >= 36 &&
                                Math.abs(row.xStart + row.barWidth - 18 - dotX) >= 20
                              ) {
                                labelX = row.xStart + row.barWidth - 8;
                                anchor = 'end';
                                labelFill = '#1e293b';
                              } else {
                                labelX = Math.min(GANTT_SVG_WIDTH - 24, row.xStart + row.barWidth + 6);
                                anchor = 'start';
                                labelFill = '#1e293b';
                              }
                            }

                            return (
                              <text
                                x={labelX}
                                y={barY + barH / 2 + 3}
                                textAnchor={anchor}
                                fontSize="8.5"
                                fontFamily="JetBrains Mono, monospace"
                                fontWeight="700"
                                fill={labelFill}
                              >
                                {row.actualProgress}%
                              </text>
                            );
                          })()}
                        </g>
                      );
                    })}

                    {report.todayInRange && (
                      <line
                        x1={report.xToday}
                        y1={0}
                        x2={report.xToday}
                        y2={report.chartHeightPx}
                        stroke="#d97706"
                        strokeWidth="1.4"
                        strokeDasharray="4 3"
                      />
                    )}

                    {report.polylinePoints && (
                      <g data-testid="client-schedule-jagged-line">
                        <polyline
                          points={report.polylinePoints}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="4.2"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          opacity="0.85"
                        />
                        <polyline
                          points={report.polylinePoints}
                          fill="none"
                          stroke="#ea580c"
                          strokeWidth="2.3"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                        {report.rows.map((row) => {
                          const seg = row.segment;
                          const cx = Math.max(3, Math.min(GANTT_SVG_WIDTH - 3, seg.xPoint));
                          const dotFill =
                            seg.kind === 'behind'
                              ? '#dc2626'
                              : seg.kind === 'ahead'
                              ? '#15803d'
                              : '#ea580c';
                          return (
                            <circle
                              key={`dot-${row.task.id}`}
                              cx={cx}
                              cy={seg.yMid}
                              r={seg.kind === 'on_track' ? 2.8 : 3.6}
                              fill={dotFill}
                              stroke="#ffffff"
                              strokeWidth="1.2"
                            />
                          );
                        })}
                      </g>
                    )}
                  </svg>
                </div>
              </div>
            )}
          </div>

          {/* 3-Column Official Signature Footer */}
          <div className="grid grid-cols-3 gap-6 pt-2 text-center text-xs">
            <div className="border border-slate-200 rounded-lg p-3">
              <p className="font-bold text-slate-900 uppercase text-[11px]">Giám sát công trình</p>
              <p className="text-[10px] text-slate-500 mt-0.5">(Ký và ghi rõ họ tên)</p>
              <div className="h-12" />
              <p className="font-semibold text-slate-800 text-[11px] border-t border-dashed border-slate-300 pt-1.5">
                {supervisorUser?.name || '............................................'}
              </p>
            </div>

            <div className="border border-slate-200 rounded-lg p-3">
              <p className="font-bold text-slate-900 uppercase text-[11px]">Quản lý dự án (PM)</p>
              <p className="text-[10px] text-slate-500 mt-0.5">(Ký và ghi rõ họ tên)</p>
              <div className="h-12" />
              <p className="font-semibold text-slate-800 text-[11px] border-t border-dashed border-slate-300 pt-1.5">
                {pmUser?.name || '............................................'}
              </p>
            </div>

            <div className="border border-slate-200 rounded-lg p-3">
              <p className="font-bold text-slate-900 uppercase text-[11px]">
                Giám đốc dự án / Chủ đầu tư
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">(Ký, đóng dấu và ghi rõ họ tên)</p>
              <div className="h-12" />
              <p className="font-semibold text-slate-800 text-[11px] border-t border-dashed border-slate-300 pt-1.5">
                {directorUser?.name || project.client || 'Ban Giám đốc Nikkoh'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
