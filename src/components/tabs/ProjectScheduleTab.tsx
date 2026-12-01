import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  CalendarRange,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Plus,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import { DailyProgressReport, Project, ScheduleTask, UserAccount } from '../../types/nikkoh';
import { formatDateVN, getRoleShortLabel } from '../../utils/formatters';
import { evaluateScheduleVariance, getTaskDurationDays } from '../../utils/calculations';
import { evaluateScheduleTabAlerts } from '../../utils/tabAlerts';
import { scrollToVisibleElement } from '../../utils/scrollAlertTarget';
import { parseScheduleFile } from '../../utils/scheduleParser';
import { uploadFileToNikkohStorage } from '../../services/storageService';
import { InteractiveGanttChart } from './InteractiveGanttChart';

interface ProjectScheduleTabProps {
  project: Project;
  currentUser: UserAccount;
  onReplaceScheduleTasks: (projectId: string, tasks: ScheduleTask[]) => void;
  onUpdateTaskActualProgress: (projectId: string, taskId: string, actualProgress: number) => void;
  onUpdateTaskDates: (
    projectId: string,
    taskId: string,
    plannedStart: string,
    plannedEnd: string
  ) => void;
  onAddDailyReport: (projectId: string, report: DailyProgressReport) => void;
}

export const ProjectScheduleTab: React.FC<ProjectScheduleTabProps> = ({
  project,
  currentUser,
  onReplaceScheduleTasks,
  onUpdateTaskActualProgress,
  onUpdateTaskDates,
  onAddDailyReport,
}) => {
  const [viewMode, setViewMode] = useState<'gantt' | 'table'>('gantt');
  const [uploadStatus, setUploadStatus] = useState<string>('');
  const [uploadError, setUploadError] = useState<string>('');
  const [confirmClearSchedule, setConfirmClearSchedule] = useState(false);

  // Daily progress report + site photo upload
  const [reportSummary, setReportSummary] = useState('');
  const [reportPhotos, setReportPhotos] = useState<string[]>([]);
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);

  const summary = evaluateScheduleVariance(project.scheduleTasks);
  const scheduleAlerts = evaluateScheduleTabAlerts(project);

  useEffect(() => {
    if (!highlightedTaskId) return;
    const t = setTimeout(() => setHighlightedTaskId(null), 3000);
    return () => clearTimeout(t);
  }, [highlightedTaskId]);

  const handleGoToDelayedTask = (taskId: string) => {
    setHighlightedTaskId(taskId);
    requestAnimationFrame(() => {
      if (viewMode === 'gantt') {
        scrollToVisibleElement([`gantt-bar-${taskId}`, `gantt-row-${taskId}`]);
      } else {
        scrollToVisibleElement([`sched-row-${taskId}`]);
      }
    });
  };

  const handleDailyPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploadError('');
    setIsUploadingPhotos(true);
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        const res = await uploadFileToNikkohStorage(file, 'progress', project.id);
        if (!res.ok || !res.publicUrl) {
          setUploadError(res.error ?? 'Không thể tải ảnh tiến độ lên Supabase Storage.');
        } else {
          uploaded.push(res.publicUrl);
        }
      }
      if (uploaded.length > 0) {
        setReportPhotos((prev) => [...prev, ...uploaded]);
      }
    } finally {
      setIsUploadingPhotos(false);
      e.target.value = '';
    }
  };

  const handleSubmitDailyReport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportSummary.trim()) return;
    onAddDailyReport(project.id, {
      id: `dr-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      reporterName: currentUser.name,
      reporterRole: currentUser.role,
      summary: reportSummary.trim(),
      photoUrls: reportPhotos,
    });
    setReportSummary('');
    setReportPhotos([]);
    setUploadStatus('Đã ghi nhận báo cáo tiến độ ngày và lưu ảnh hiện trường lên Supabase Storage.');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadStatus('');
    setConfirmClearSchedule(false);
    try {
      const parsed = await parseScheduleFile(file, {
        projectStartDate: project.startDate,
        projectEndDate: project.endDate,
      });
      if (parsed.length === 0) {
        setUploadError(
          'Không tìm thấy dòng đầu việc hợp lệ nào (phải có cột Description/Hạng mục và ngày Start/End hợp lệ trong file). Các dòng thông tin chung/tiêu đề không có ngày đã bị lọc bỏ.'
        );
        return;
      }
      onReplaceScheduleTasks(project.id, parsed);
      setUploadStatus(`Đã nhập thành công ${parsed.length} đầu việc hợp lệ từ tệp "${file.name}".`);
      setViewMode('gantt');
    } catch {
      setUploadError('Lỗi đọc tệp tiến độ. Hỗ trợ định dạng .xlsx, .csv hoặc .xml (MS Project).');
    }
    e.target.value = '';
  };

  const handleConfirmClearSchedule = () => {
    onReplaceScheduleTasks(project.id, []);
    setConfirmClearSchedule(false);
    setUploadError('');
    setUploadStatus('Đã xóa toàn bộ danh sách tiến độ hiện tại. Bạn có thể tải lên tệp Excel mới.');
  };

  const handleDownloadSampleCsv = () => {
    const csvContent = [
      'WBS,Tên công việc,Bắt đầu,Kết thúc,Kế hoạch,Thực tế,Phụ trách',
      '1.1,Phá dỡ & Che chắn mặt bằng,2026-11-01,2026-11-07,100,100,Giám sát công trình',
      '1.2,Thi công MEP âm trần & PCCC,2026-11-08,2026-11-20,100,90,PM / Nhà thầu MEP',
      '2.1,Đóng vách thạch cao & Bả matit,2026-11-18,2026-11-30,85,65,Giám sát công trình',
      '2.2,Lắp đặt đồ gỗ nội thất & Đá,2026-11-28,2026-12-15,30,30,Purchasing / Giám sát',
    ].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.code}_Mau_Tien_Do.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportUpdatedScheduleExcel = () => {
    const rows = project.scheduleTasks.map((t) => ({
      WBS: t.wbs,
      'Tên công việc': t.name,
      'Bắt đầu': formatDateVN(t.plannedStart),
      'Kết thúc': formatDateVN(t.plannedEnd),
      'Thời lượng (ngày)': getTaskDurationDays(t.plannedStart, t.plannedEnd),
      '% Kế hoạch': t.plannedProgress,
      '% Thực tế': t.actualProgress,
      'Phụ trách': t.assigneeRole,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TienDo_Gantt');
    XLSX.writeFile(wb, `${project.code}_TienDo_CapNhat.xlsx`);
  };

  const chartData = project.scheduleTasks.map((t) => ({
    wbs: t.wbs,
    name: t.name.length > 22 ? `${t.name.slice(0, 22)}...` : t.name,
    planned: t.plannedProgress,
    actual: t.actualProgress,
  }));

  const canUpdateProgress =
    currentUser.role === 'SUPER_ADMIN' ||
    currentUser.role === 'PROJECT_DIRECTOR' ||
    currentUser.role === 'PM' ||
    currentUser.role === 'SITE_SUPERVISOR';

  return (
    <div className="space-y-6">
      {/* Top Delayed Schedule Tasks Alert Banner */}
      {scheduleAlerts.hasAnyAlert && (
        <div className="p-4 rounded-xl bg-red-50/85 border border-red-300 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 flex-1 min-w-[240px]">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900">
                <p className="font-bold text-sm">
                  Cảnh báo{' '}
                  <span className="font-mono-tabular">{scheduleAlerts.delayedTasks.length}</span> đầu việc
                  đang chậm tiến độ (Thực tế &lt; Kế hoạch)
                </p>
                <p className="mt-0.5">
                  Đầu việc chậm lớn nhất:{' '}
                  <strong>
                    {scheduleAlerts.delayedTasks[0].task.wbs} —{' '}
                    {scheduleAlerts.delayedTasks[0].task.name}
                  </strong>{' '}
                  (Chậm{' '}
                  <span className="font-mono-tabular font-bold">
                    {scheduleAlerts.delayedTasks[0].lagPercent}%
                  </span>
                  ).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleGoToDelayedTask(scheduleAlerts.delayedTasks[0].task.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Đi tới xử lý</span>
              <ArrowDownRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {scheduleAlerts.delayedTasks.length > 1 && (
            <div className="pt-2 border-t border-red-200/80 flex flex-wrap items-center gap-2 text-[11px] text-red-900">
              <span className="font-semibold">Các hạng mục chậm khác:</span>
              {scheduleAlerts.delayedTasks.slice(0, 4).map(({ task, lagPercent }) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => handleGoToDelayedTask(task.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-300 bg-white hover:bg-red-100 text-red-800 font-semibold cursor-pointer whitespace-nowrap"
                >
                  <span className="font-mono-tabular">{task.wbs}</span>
                  <span className="truncate max-w-[160px]">{task.name}</span>
                  <span className="font-mono-tabular text-red-600">(-{lagPercent}%)</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upload Bar & View Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Quản lý Tiến độ &amp; Biểu đồ Gantt Tương tác
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Giám sát tải lên tệp tiến độ Excel (.xlsx), CSV (.csv) hoặc MS Project (.xml); kéo thả trực tiếp trên Gantt để điều chỉnh ngày bắt đầu / kết thúc.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Tải file mẫu CSV</span>
            </button>

            <button
              type="button"
              onClick={handleExportUpdatedScheduleExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Xuất Tiến độ (.xlsx)</span>
            </button>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Tải lên Tiến độ (.xlsx / .csv / .xml)</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.xml"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {canUpdateProgress && (
              <button
                type="button"
                disabled={project.scheduleTasks.length === 0}
                onClick={() => setConfirmClearSchedule(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-300 bg-white hover:bg-red-50 disabled:opacity-45 disabled:cursor-not-allowed text-red-700 text-xs font-semibold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa toàn bộ tiến độ</span>
              </button>
            )}
          </div>
        </div>

        {confirmClearSchedule && (
          <div
            role="alertdialog"
            aria-label="Xác nhận xóa toàn bộ tiến độ"
            className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="text-red-900">
              <p className="font-bold">
                Xác nhận xóa toàn bộ {project.scheduleTasks.length} đầu việc tiến độ hiện tại?
              </p>
              <p className="text-red-700 mt-0.5">
                Thao tác này sẽ làm trống bảng tiến độ để bạn nhập lại tệp Excel mới sạch sẽ.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearSchedule(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmClearSchedule}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                Xác nhận xóa toàn bộ
              </button>
            </div>
          </div>
        )}

        {/* View Switcher */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('gantt')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'gantt'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5 text-amber-600" />
              <span>Chế độ Biểu đồ Gantt (Kéo thả)</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 text-slate-600" />
              <span>Bảng đầu việc &amp; Đối soát (%)</span>
            </button>
          </div>

          <span className="text-xs text-slate-500">
            {canUpdateProgress
              ? 'Được phép kéo thả thanh Gantt, chỉnh ngày và cập nhật % thực tế'
              : 'Chế độ chỉ xem theo phân quyền'}
          </span>
        </div>
      </div>

      {uploadStatus && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800 font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{uploadStatus}</span>
        </div>
      )}

      {uploadError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-700 font-semibold">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Variance KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tổng số đầu việc</p>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1">
            {summary.totalTasks} hạng mục
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tiến độ Kế hoạch trung bình</p>
          <p className="text-xl font-bold text-slate-700 font-mono-tabular mt-1">
            {summary.avgPlannedProgress}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tiến độ Thực tế đạt được</p>
          <p
            className={`text-xl font-bold font-mono-tabular mt-1 ${
              summary.variancePercent < 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {summary.avgActualProgress}% ({summary.variancePercent >= 0 ? `+${summary.variancePercent}%` : `${summary.variancePercent}%`})
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Đầu việc đang chậm tiến độ</p>
          <p className={`text-xl font-bold font-mono-tabular mt-1 ${summary.delayedTasksCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
            {summary.delayedTasksCount} đầu việc
          </p>
        </div>
      </div>

      {/* VIEW MODE 1: INTERACTIVE GANTT CHART */}
      {viewMode === 'gantt' && (
        <InteractiveGanttChart
          tasks={project.scheduleTasks}
          projectStart={project.startDate}
          projectEnd={project.endDate}
          canEditDates={canUpdateProgress}
          highlightedTaskId={highlightedTaskId}
          onUpdateTaskDates={(taskId, newStart, newEnd) =>
            onUpdateTaskDates(project.id, taskId, newStart, newEnd)
          }
        />
      )}

      {/* VIEW MODE 2: TASK TABLE & PROGRESS BAR CHART */}
      {viewMode === 'table' && (
        <>
          {chartData.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h4 className="text-sm font-bold text-slate-900 mb-4">
                Biểu đồ đối soát % Kế hoạch vs % Thực tế theo từng đầu việc
              </h4>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="wbs" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      formatter={(val: unknown) => `${val}%`}
                      contentStyle={{ fontSize: 12, borderRadius: 8 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="planned" name="% Kế hoạch" fill="#64748B" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="actual" name="% Thực tế" fill="#D97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Danh sách đầu việc &amp; Điều chỉnh ngày thực hiện
              </h4>
              <span className="text-xs text-slate-500">
                {canUpdateProgress ? 'Có thể chỉnh trực tiếp ngày BĐ/KT và % Thực tế' : 'Chế độ chỉ xem'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 w-16">WBS</th>
                    <th className="py-3 px-3">Tên công việc / Hạng mục</th>
                    <th className="py-3 px-3">Ngày bắt đầu</th>
                    <th className="py-3 px-3">Ngày kết thúc</th>
                    <th className="py-3 px-3 text-right">% Kế hoạch</th>
                    <th className="py-3 px-3 text-right">% Thực tế</th>
                    <th className="py-3 px-3">Đối soát tự động</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {project.scheduleTasks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        Chưa có tệp tiến độ. Hãy tải lên tệp .xlsx, .csv hoặc .xml (MS Project) ở nút phía trên.
                      </td>
                    </tr>
                  ) : (
                    project.scheduleTasks.map((task) => {
                      const diff = task.actualProgress - task.plannedProgress;
                      const isDelayed = diff < 0;
                      const isHighlighted = highlightedTaskId === task.id;

                      return (
                        <tr
                          key={task.id}
                          id={`sched-row-${task.id}`}
                          className={`transition-all duration-300 ${
                            isHighlighted
                              ? 'bg-red-100/90 ring-2 ring-inset ring-red-500'
                              : isDelayed
                              ? 'bg-red-50/60'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 px-3 font-mono-tabular font-semibold text-slate-700">
                            {task.wbs}
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-semibold text-slate-900">{task.name}</p>
                            <p className="text-[11px] text-slate-500">{task.assigneeRole}</p>
                          </td>
                          <td className="py-3 px-3">
                            {canUpdateProgress ? (
                              <input
                                type="date"
                                aria-label={`Ngày bắt đầu ${task.name}`}
                                value={task.plannedStart}
                                onChange={(e) => {
                                  const nextStart = e.target.value;
                                  if (nextStart && nextStart <= task.plannedEnd) {
                                    onUpdateTaskDates(project.id, task.id, nextStart, task.plannedEnd);
                                  }
                                }}
                                className="px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular">{formatDateVN(task.plannedStart)}</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            {canUpdateProgress ? (
                              <input
                                type="date"
                                aria-label={`Ngày kết thúc ${task.name}`}
                                value={task.plannedEnd}
                                onChange={(e) => {
                                  const nextEnd = e.target.value;
                                  if (nextEnd && nextEnd >= task.plannedStart) {
                                    onUpdateTaskDates(project.id, task.id, task.plannedStart, nextEnd);
                                  }
                                }}
                                className="px-2 py-1 border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular">{formatDateVN(task.plannedEnd)}</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-700">
                            {task.plannedProgress}%
                          </td>
                          <td className="py-3 px-3 text-right">
                            {canUpdateProgress ? (
                              <input
                                type="number"
                                aria-label={`Tiến độ thực tế ${task.name}`}
                                min={0}
                                max={100}
                                value={task.actualProgress}
                                onChange={(e) =>
                                  onUpdateTaskActualProgress(
                                    project.id,
                                    task.id,
                                    Math.max(0, Math.min(100, Number(e.target.value)))
                                  )
                                }
                                className="w-16 px-2 py-1 text-right border border-slate-300 rounded font-mono-tabular bg-white"
                              />
                            ) : (
                              <span className="font-mono-tabular font-bold">{task.actualProgress}%</span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {task.actualProgress >= 100 ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Hoàn thành</span>
                              </span>
                            ) : isDelayed ? (
                              <span className="inline-flex items-center gap-1 text-red-700 font-semibold font-mono-tabular">
                                <Clock className="w-3.5 h-3.5" />
                                <span>Chậm {Math.abs(diff)}%</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đúng tiến độ</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Daily Progress Report & Site Photo Upload (nikkoh_files) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Camera className="w-4 h-4 text-amber-600" />
              <span>Báo cáo Tiến độ Ngày &amp; Ảnh Hiện trường ({(project.dailyReports ?? []).length})</span>
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Giám sát chụp/tải ảnh hiện trường hàng ngày trực tiếp lên bucket Supabase Storage (nikkoh_files) để cập nhật Real-time về Ban Giám đốc.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmitDailyReport} className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 text-xs">
            <div className="lg:col-span-3">
              <label className="block font-semibold text-slate-700 mb-1">
                Nội dung công việc &amp; Nhân lực thi công trong ngày *
              </label>
              <input
                type="text"
                required
                value={reportSummary}
                onChange={(e) => setReportSummary(e.target.value)}
                placeholder="VD: Hoàn thiện đóng trần thạch cao khu sảnh tầng 14, 12 thợ đang thi công..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tải ảnh hiện trường (Storage)
              </label>
              <label className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-slate-500">
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                <span>
                  {isUploadingPhotos
                    ? 'Đang tải ảnh...'
                    : reportPhotos.length > 0
                    ? `Đã tải ${reportPhotos.length} ảnh`
                    : 'Chọn ảnh hiện trường'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={isUploadingPhotos}
                  onChange={handleDailyPhotoUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {reportPhotos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {reportPhotos.map((url, idx) => (
                <img
                  key={idx}
                  src={url}
                  alt={`Ảnh hiện trường ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 object-cover rounded-lg border border-slate-300"
                />
              ))}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isUploadingPhotos}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Gửi báo cáo tiến độ ngày</span>
            </button>
          </div>
        </form>

        {(project.dailyReports ?? []).length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-4">
            Chưa có nhật ký báo cáo tiến độ ngày cho công trình này.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {(project.dailyReports ?? []).map((dr) => (
              <div key={dr.id} className="py-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {dr.reporterName} ({getRoleShortLabel(dr.reporterRole)})
                  </span>
                  <span className="font-mono-tabular text-slate-500">
                    {formatDateVN(dr.date)}
                  </span>
                </div>
                <p className="text-slate-700 leading-relaxed">{dr.summary}</p>
                {dr.photoUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {dr.photoUrls.map((url, idx) => (
                      <a key={idx} href={url} target="_blank" rel="noreferrer">
                        <img
                          src={url}
                          alt={`Báo cáo ngày ${dr.date} #${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-20 h-20 object-cover rounded-lg border border-slate-200 hover:opacity-90"
                        />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
