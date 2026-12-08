import React, { useEffect, useRef, useState } from 'react';
import { Activity, GripVertical, MoveHorizontal, ZoomIn, ZoomOut } from 'lucide-react';
import { ScheduleTask } from '../../types/nikkoh';
import { formatDateVN } from '../../utils/formatters';
import {
  applyGanttDragDelta,
  computeGanttProgressLinePoints,
  diffDays,
  evaluateScheduleTaskProgress,
  GanttDragMode,
  GanttProgressLineSegment,
  getGanttTimelineDates,
  getLocalDateStr,
  getTaskDurationDays,
} from '../../utils/calculations';

const GANTT_ROW_HEIGHT_PX = 56;
const GANTT_LEFT_COL_WIDTH_PX = 384;

interface InteractiveGanttChartProps {
  tasks: ScheduleTask[];
  projectStart: string;
  projectEnd: string;
  todayStr?: string;
  canEditDates: boolean;
  canEditProgress?: boolean;
  onUpdateTaskDates: (taskId: string, plannedStart: string, plannedEnd: string) => void;
  onUpdateTaskProgress?: (taskId: string, actualProgress: number) => void;
}

interface ActiveDragState {
  taskId: string;
  mode: GanttDragMode;
  originX: number;
  initialStart: string;
  initialEnd: string;
  deltaDays: number;
}

export const InteractiveGanttChart: React.FC<InteractiveGanttChartProps> = ({
  tasks,
  projectStart,
  projectEnd,
  todayStr: todayStrProp,
  canEditDates,
  canEditProgress = false,
  onUpdateTaskDates,
  onUpdateTaskProgress,
}) => {
  const [dayWidthPx, setDayWidthPx] = useState<number>(28); // 28px = daily detail, 16px = compact
  const [showJaggedLine, setShowJaggedLine] = useState<boolean>(true);
  const [hoveredSegment, setHoveredSegment] = useState<GanttProgressLineSegment | null>(null);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);

  // Inline % completion editing on left WBS column
  const [editingProgressTaskId, setEditingProgressTaskId] = useState<string | null>(null);
  const [progressDraft, setProgressDraft] = useState<string>('');
  const progressInputRef = useRef<HTMLInputElement | null>(null);
  const progressCommitLockRef = useRef<boolean>(false);

  const allowInlineProgressEdit = Boolean(canEditProgress && onUpdateTaskProgress);

  useEffect(() => {
    if (!editingProgressTaskId) return;
    progressCommitLockRef.current = false;
    const el = progressInputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [editingProgressTaskId]);

  const startInlineProgressEdit = (task: ScheduleTask) => {
    if (!allowInlineProgressEdit) return;
    progressCommitLockRef.current = false;
    setEditingProgressTaskId(task.id);
    setProgressDraft(String(task.actualProgress));
  };

  const cancelInlineProgressEdit = () => {
    progressCommitLockRef.current = true;
    setEditingProgressTaskId(null);
  };

  const commitInlineProgressEdit = (task: ScheduleTask, rawValue: string) => {
    if (progressCommitLockRef.current) return;
    progressCommitLockRef.current = true;
    setEditingProgressTaskId(null);

    if (!allowInlineProgressEdit || !onUpdateTaskProgress) return;
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.max(0, Math.min(100, Math.round(parsed)));
    if (clamped !== task.actualProgress) {
      onUpdateTaskProgress(task.id, clamped);
    }
  };

  const { timelineStart, dates } = getGanttTimelineDates(tasks, projectStart, projectEnd);
  const todayStr = todayStrProp || getLocalDateStr();
  const todayOffsetDays = diffDays(todayStr, timelineStart);
  const showTodayLine = todayOffsetDays >= 0 && todayOffsetDays < dates.length;

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const dx = e.clientX - current.originX;
      const deltaDays = Math.round(dx / dayWidthPx);
      if (deltaDays !== current.deltaDays) {
        const next = { ...current, deltaDays };
        dragRef.current = next;
        setDragState(next);
      }
    };

    const handlePointerUp = () => {
      const current = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (current && current.deltaDays !== 0) {
        const updated = applyGanttDragDelta(
          current.initialStart,
          current.initialEnd,
          current.mode,
          current.deltaDays
        );
        onUpdateTaskDates(current.taskId, updated.plannedStart, updated.plannedEnd);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [Boolean(dragState), dayWidthPx, onUpdateTaskDates]);

  const startDrag = (
    e: React.PointerEvent,
    task: ScheduleTask,
    mode: GanttDragMode
  ) => {
    if (!canEditDates) return;
    e.preventDefault();
    e.stopPropagation();
    const initial: ActiveDragState = {
      taskId: task.id,
      mode,
      originX: e.clientX,
      initialStart: task.plannedStart,
      initialEnd: task.plannedEnd,
      deltaDays: 0,
    };
    dragRef.current = initial;
    setDragState(initial);
  };

  if (tasks.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Chưa có đầu việc tiến độ nào. Hãy tải lên tệp .xlsx, .csv hoặc .xml (MS Project) để hiển thị biểu đồ Gantt.
      </div>
    );
  }

  const timelineWidthPx = dates.length * dayWidthPx;
  const labelInterval = dayWidthPx >= 24 ? 2 : 7;

  const activePreview = dragState
    ? applyGanttDragDelta(
        dragState.initialStart,
        dragState.initialEnd,
        dragState.mode,
        dragState.deltaDays
      )
    : null;
  const activeTask = dragState ? tasks.find((t) => t.id === dragState.taskId) : null;

  const effectiveTasks = tasks.map((task) => {
    if (dragState?.taskId === task.id && activePreview) {
      return {
        ...task,
        plannedStart: activePreview.plannedStart,
        plannedEnd: activePreview.plannedEnd,
      };
    }
    return task;
  });

  const progressSegments = showTodayLine
    ? computeGanttProgressLinePoints(
        effectiveTasks,
        timelineStart,
        todayStr,
        dayWidthPx,
        GANTT_ROW_HEIGHT_PX
      )
    : [];

  const totalGridHeightPx = tasks.length * GANTT_ROW_HEIGHT_PX;
  const xTodayPx = todayOffsetDays * dayWidthPx + dayWidthPx / 2;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Gantt Toolbar */}
      <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            Biểu đồ Gantt Tương tác ({dates.length} ngày · {formatDateVN(timelineStart)} –{' '}
            {formatDateVN(dates[dates.length - 1])})
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            {canEditDates && allowInlineProgressEdit
              ? 'Nhấp trực tiếp vào ô % bên trái để cập nhật tiến độ (0–100%), hoặc kéo thanh Gantt để điều chỉnh ngày bắt đầu/kết thúc.'
              : canEditDates
              ? 'Kéo thân thanh công việc để dời lịch, hoặc kéo mép trái/phải để điều chỉnh ngày bắt đầu và ngày kết thúc.'
              : 'Chế độ chỉ xem biểu đồ Gantt theo quyền vai trò hiện tại.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activePreview && activeTask && (
            <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900 font-mono-tabular">
              {activeTask.wbs}: {formatDateVN(activePreview.plannedStart)} →{' '}
              {formatDateVN(activePreview.plannedEnd)} (
              {getTaskDurationDays(activePreview.plannedStart, activePreview.plannedEnd)} ngày)
            </div>
          )}

          {/* Toggle Switch: Dynamic Jagged Progress Line */}
          <button
            type="button"
            role="switch"
            aria-checked={showJaggedLine}
            onClick={() => {
              setShowJaggedLine((prev) => !prev);
              setHoveredSegment(null);
            }}
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              showJaggedLine
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Activity
              className={`w-3.5 h-3.5 ${showJaggedLine ? 'text-amber-600' : 'text-slate-400'}`}
            />
            <span>Hiển thị đường răng cưa tiến độ</span>
            <span
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                showJaggedLine ? 'bg-amber-500' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                  showJaggedLine ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setDayWidthPx(28)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                dayWidthPx >= 24
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Theo ngày</span>
            </button>
            <button
              type="button"
              onClick={() => setDayWidthPx(16)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                dayWidthPx < 24
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ZoomOut className="w-3.5 h-3.5" />
              <span>Tổng quan tuần</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Gantt Grid */}
      <div className="overflow-x-auto select-none">
        <div className="min-w-max">
          {/* Timeline Header Row */}
          <div className="flex border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
            <div
              style={{ width: GANTT_LEFT_COL_WIDTH_PX }}
              className="shrink-0 sticky left-0 z-40 bg-slate-50 border-r border-slate-200 px-4 py-2.5 flex items-center justify-between"
            >
              <span>WBS · Đầu việc thi công</span>
              <span>{allowInlineProgressEdit ? '% Thực tế (Nhấp sửa)' : '% Thực tế'}</span>
            </div>

            <div className="relative flex" style={{ width: timelineWidthPx }}>
              {dates.map((d, i) => {
                const dt = new Date(`${d}T00:00:00`);
                const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
                const showTick = i % labelInterval === 0 || i === 0;
                const parts = d.split('-');
                return (
                  <div
                    key={d}
                    style={{ width: dayWidthPx }}
                    className={`relative shrink-0 border-r border-slate-200/70 py-2.5 font-mono-tabular ${
                      isWeekend ? 'bg-slate-100/80 text-slate-500' : ''
                    } ${d === todayStr ? 'bg-amber-100/70 text-amber-900 font-bold' : ''}`}
                  >
                    {showTick ? (
                      <span className="relative z-10 block pl-1 text-[10px] leading-none whitespace-nowrap pointer-events-none">
                        {parts[2]}/{parts[1]}
                      </span>
                    ) : (
                      <span className="block text-[10px] leading-none opacity-0 select-none">.</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Task Rows + Dynamic Jagged Progress Line SVG Overlay */}
          <div className="relative">
            {effectiveTasks.map((task) => {
              const isDraggingThis = dragState?.taskId === task.id;
              const startOffsetDays = diffDays(task.plannedStart, timelineStart);
              const durationDays = getTaskDurationDays(task.plannedStart, task.plannedEnd);
              const leftPx = startOffsetDays * dayWidthPx;
              const widthPx = Math.max(dayWidthPx, durationDays * dayWidthPx);
              const evaluation = evaluateScheduleTaskProgress(
                {
                  plannedStart: task.plannedStart,
                  plannedEnd: task.plannedEnd,
                  actualProgress: task.actualProgress,
                },
                todayStr
              );
              const isDelayed = evaluation.isDelayed;
              const isOverdue = evaluation.status === 'OVERDUE';
              const isNotStarted = evaluation.status === 'NOT_STARTED';
              const isOnTrack = evaluation.status === 'ON_TRACK';
              const isCompleted = evaluation.status === 'COMPLETED';
              const compactStatusLabel = isOverdue
                ? `Trễ hạn (-${evaluation.delayPercent}%)`
                : evaluation.statusLabel;

              return (
                <div
                  key={task.id}
                  id={`alert-target-gantt-${task.id}`}
                  style={{ height: GANTT_ROW_HEIGHT_PX }}
                  className="flex items-stretch border-b border-slate-100 last:border-b-0 hover:bg-slate-50/70 box-border"
                >
                  {/* Sticky Left Column */}
                  <div
                    style={{ width: GANTT_LEFT_COL_WIDTH_PX }}
                    className="shrink-0 sticky left-0 z-30 bg-white border-r border-slate-200 px-4 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate" title={task.name}>
                        <span className="font-mono-tabular text-slate-500 mr-1.5">{task.wbs}</span>
                        {task.name}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5 whitespace-nowrap truncate">
                        {formatDateVN(task.plannedStart)} →{' '}
                        {formatDateVN(task.plannedEnd)} · {durationDays} ngày
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {allowInlineProgressEdit ? (
                        editingProgressTaskId === task.id ? (
                          <div className="inline-flex items-center justify-end gap-0.5 select-text">
                            <input
                              ref={progressInputRef}
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={100}
                              step={1}
                              data-testid={`gantt-progress-input-${task.id}`}
                              aria-label={`Nhập % hoàn thành ${task.name}`}
                              value={progressDraft}
                              onChange={(e) => setProgressDraft(e.target.value)}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitInlineProgressEdit(task, progressDraft);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelInlineProgressEdit();
                                }
                              }}
                              onBlur={() => commitInlineProgressEdit(task, progressDraft)}
                              className="w-12 px-1 py-0.5 text-right text-[11px] font-mono-tabular font-bold text-slate-900 bg-white border border-amber-500 rounded ring-2 ring-amber-200 outline-none select-text [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            />
                            <span className="text-[10px] font-mono-tabular font-bold text-slate-500">
                              %
                            </span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid={`gantt-progress-btn-${task.id}`}
                            aria-label={`Chỉnh sửa % hoàn thành ${task.name}: hiện tại ${task.actualProgress}%`}
                            title="Nhấp để nhập trực tiếp % hoàn thành (0–100)"
                            onClick={(e) => {
                              e.stopPropagation();
                              startInlineProgressEdit(task);
                            }}
                            className={`inline-flex items-center justify-end gap-0.5 rounded border border-dashed px-1.5 py-0.5 text-[11px] font-mono-tabular font-bold transition-colors cursor-text hover:border-amber-500 hover:bg-amber-50 ${
                              isCompleted
                                ? 'border-emerald-300 bg-emerald-50/60 text-emerald-700'
                                : isOverdue
                                ? 'border-red-300 bg-red-50/60 text-red-700'
                                : isDelayed
                                ? 'border-red-300 bg-red-50/60 text-red-600'
                                : isOnTrack
                                ? 'border-blue-300 bg-blue-50/60 text-blue-700'
                                : 'border-slate-300 bg-slate-50/80 text-slate-600'
                            }`}
                          >
                            <span>{task.actualProgress}</span>
                            <span className="text-[10px] opacity-75">%</span>
                          </button>
                        )
                      ) : (
                        <span
                          data-testid={`gantt-progress-readonly-${task.id}`}
                          className={`block text-[11px] font-mono-tabular font-bold ${
                            isCompleted
                              ? 'text-emerald-700'
                              : isOverdue
                              ? 'text-red-700'
                              : isDelayed
                              ? 'text-red-600'
                              : isOnTrack
                              ? 'text-blue-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {task.actualProgress}%
                        </span>
                      )}
                      <span
                        title={evaluation.statusLabel}
                        className={`block text-[10px] font-medium whitespace-nowrap mt-0.5 ${
                          isCompleted
                            ? 'text-emerald-700'
                            : isOnTrack
                            ? 'text-blue-700'
                            : isOverdue
                            ? 'text-red-700 font-semibold'
                            : isDelayed
                            ? 'text-red-600'
                            : 'text-slate-400'
                        }`}
                      >
                        {compactStatusLabel}
                      </span>
                    </div>
                  </div>

                  {/* Gantt Track Area */}
                  <div
                    className="relative flex items-center"
                    style={{ width: timelineWidthPx, height: GANTT_ROW_HEIGHT_PX }}
                  >
                    {/* Vertical Day Grid Background */}
                    <div className="absolute inset-0 flex pointer-events-none">
                      {dates.map((d) => {
                        const dt = new Date(`${d}T00:00:00`);
                        const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
                        return (
                          <div
                            key={d}
                            style={{ width: dayWidthPx }}
                            className={`h-full shrink-0 border-r border-slate-100 ${
                              isWeekend ? 'bg-slate-50/80' : ''
                            }`}
                          />
                        );
                      })}
                    </div>

                    {/* Straight Vertical Today Marker (only when Jagged Progress Line is toggled OFF) */}
                    {showTodayLine && !showJaggedLine && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-amber-500/75 z-10 pointer-events-none"
                        style={{ left: xTodayPx }}
                      />
                    )}

                    {/* Draggable & Resizable Task Bar */}
                    <div
                      data-testid={`gantt-bar-${task.id}`}
                      data-status={evaluation.status}
                      onPointerDown={(e) => startDrag(e, task, 'move')}
                      role="group"
                      aria-label={`Thanh tiến độ ${task.name}, từ ${formatDateVN(
                        task.plannedStart
                      )} đến ${formatDateVN(task.plannedEnd)}, trạng thái ${evaluation.statusLabel}`}
                      style={{
                        left: `${leftPx}px`,
                        width: `${widthPx}px`,
                      }}
                      className={`absolute h-7 rounded-md border flex items-center overflow-hidden transition-shadow z-10 ${
                        isDraggingThis
                          ? 'ring-2 ring-amber-500 shadow-md opacity-95'
                          : 'shadow-xs'
                      } ${
                        isOverdue
                          ? 'bg-red-100 border-red-400'
                          : isDelayed
                          ? 'bg-red-100 border-red-300'
                          : isCompleted
                          ? 'bg-emerald-100 border-emerald-300'
                          : isOnTrack
                          ? 'bg-blue-100 border-blue-300'
                          : 'bg-slate-100 border-slate-300'
                      } ${canEditDates ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    >
                      {/* Actual Progress Fill */}
                      <div
                        className={`h-full transition-none pointer-events-none ${
                          isCompleted
                            ? 'bg-emerald-600'
                            : isOverdue
                            ? 'bg-red-600'
                            : isDelayed
                            ? 'bg-red-500'
                            : isOnTrack
                            ? 'bg-blue-600'
                            : 'bg-slate-400'
                        }`}
                        style={{ width: `${task.actualProgress}%` }}
                      />

                      {/* Left Resize Handle */}
                      {canEditDates && (
                        <button
                          type="button"
                          data-testid={`gantt-resize-start-${task.id}`}
                          aria-label={`Điều chỉnh ngày bắt đầu ${task.name}`}
                          onPointerDown={(e) => startDrag(e, task, 'resize-start')}
                          className="absolute left-0 top-0 bottom-0 w-2.5 bg-slate-900/20 hover:bg-amber-600/80 flex items-center justify-center cursor-ew-resize z-20"
                        >
                          <GripVertical className="w-2.5 h-2.5 text-white" />
                        </button>
                      )}

                      {/* Center Progress Label */}
                      <span
                        className={`absolute inset-0 flex items-center justify-center gap-1 text-[10px] font-bold pointer-events-none px-3 truncate ${
                          task.actualProgress >= 58
                            ? 'text-white drop-shadow-xs'
                            : isDelayed
                            ? 'text-red-900'
                            : isOnTrack
                            ? 'text-blue-950'
                            : isNotStarted
                            ? 'text-slate-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {canEditDates && widthPx >= 76 && (
                          <MoveHorizontal className="w-3 h-3 opacity-80 shrink-0" />
                        )}
                        <span className="font-mono-tabular">{task.actualProgress}%</span>
                      </span>

                      {/* Right Resize Handle */}
                      {canEditDates && (
                        <button
                          type="button"
                          data-testid={`gantt-resize-end-${task.id}`}
                          aria-label={`Điều chỉnh ngày kết thúc ${task.name}`}
                          onPointerDown={(e) => startDrag(e, task, 'resize-end')}
                          className="absolute right-0 top-0 bottom-0 w-2.5 bg-slate-900/20 hover:bg-amber-600/80 flex items-center justify-center cursor-ew-resize z-20"
                        >
                          <GripVertical className="w-2.5 h-2.5 text-white" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Dynamic Jagged Progress Line SVG Overlay */}
            {showTodayLine && showJaggedLine && progressSegments.length > 0 && (
              <div
                style={{
                  left: GANTT_LEFT_COL_WIDTH_PX,
                  width: timelineWidthPx,
                  height: totalGridHeightPx,
                }}
                className="absolute top-0 z-20 pointer-events-none"
              >
                <svg
                  data-testid="gantt-jagged-progress-svg"
                  width={timelineWidthPx}
                  height={totalGridHeightPx}
                  className="block overflow-visible pointer-events-none"
                >
                  {/* Subtle vertical dashed baseline at Today (X_today) */}
                  <line
                    x1={xTodayPx}
                    y1={0}
                    x2={xTodayPx}
                    y2={totalGridHeightPx}
                    stroke="#F59E0B"
                    strokeWidth={1.25}
                    strokeOpacity={0.5}
                    strokeDasharray="4 4"
                  />

                  {/* Per-row continuous jagged line segments & translucent lag/lead wedges */}
                  {progressSegments.map((seg) => {
                    if (seg.kind === 'behind') {
                      const pts = `${seg.xToday},${seg.yTop} ${seg.xPoint},${seg.yMid} ${seg.xToday},${seg.yBottom}`;
                      return (
                        <g key={seg.taskId}>
                          <polygon
                            points={pts}
                            fill="#EF4444"
                            fillOpacity={0.1}
                          />
                          <polyline
                            points={pts}
                            fill="none"
                            stroke="#DC2626"
                            strokeWidth={2.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <circle
                            cx={seg.xPoint}
                            cy={seg.yMid}
                            r={4.5}
                            fill="#DC2626"
                            stroke="#FFFFFF"
                            strokeWidth={1.75}
                          />
                          {/* Larger invisible hit area for smooth vertex hover tooltip */}
                          <circle
                            data-testid={`jagged-vertex-${seg.taskId}`}
                            cx={seg.xPoint}
                            cy={seg.yMid}
                            r={10}
                            fill="transparent"
                            className="pointer-events-auto cursor-pointer"
                            onMouseEnter={() => setHoveredSegment(seg)}
                            onMouseLeave={() => setHoveredSegment((cur) => (cur?.taskId === seg.taskId ? null : cur))}
                          />
                        </g>
                      );
                    }

                    if (seg.kind === 'ahead') {
                      const pts = `${seg.xToday},${seg.yTop} ${seg.xPoint},${seg.yMid} ${seg.xToday},${seg.yBottom}`;
                      return (
                        <g key={seg.taskId}>
                          <polygon
                            points={pts}
                            fill="#10B981"
                            fillOpacity={0.12}
                          />
                          <polyline
                            points={pts}
                            fill="none"
                            stroke="#059669"
                            strokeWidth={2.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <circle
                            cx={seg.xPoint}
                            cy={seg.yMid}
                            r={4.5}
                            fill="#059669"
                            stroke="#FFFFFF"
                            strokeWidth={1.75}
                          />
                          <circle
                            data-testid={`jagged-vertex-${seg.taskId}`}
                            cx={seg.xPoint}
                            cy={seg.yMid}
                            r={10}
                            fill="transparent"
                            className="pointer-events-auto cursor-pointer"
                            onMouseEnter={() => setHoveredSegment(seg)}
                            onMouseLeave={() => setHoveredSegment((cur) => (cur?.taskId === seg.taskId ? null : cur))}
                          />
                        </g>
                      );
                    }

                    // Straight vertical segment at X_today (on track / completed past / untouched future)
                    return (
                      <line
                        key={seg.taskId}
                        x1={seg.xToday}
                        y1={seg.yTop}
                        x2={seg.xToday}
                        y2={seg.yBottom}
                        stroke="#D97706"
                        strokeWidth={2.25}
                        strokeLinecap="round"
                      />
                    );
                  })}
                </svg>

                {/* Hover Vertex Tooltip */}
                {hoveredSegment && (
                  <div
                    role="tooltip"
                    data-testid="jagged-vertex-tooltip"
                    style={{
                      left: Math.min(
                        Math.max(8, hoveredSegment.xPoint + (hoveredSegment.kind === 'behind' ? -8 : 12)),
                        Math.max(8, timelineWidthPx - 210)
                      ),
                      top: Math.max(4, hoveredSegment.yMid - 42),
                    }}
                    className={`absolute z-30 pointer-events-none px-2.5 py-1.5 rounded-lg shadow-lg border text-[11px] leading-snug whitespace-nowrap ${
                      hoveredSegment.kind === 'behind'
                        ? 'bg-slate-900 border-red-500/60 text-white'
                        : 'bg-slate-900 border-emerald-500/60 text-white'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          hoveredSegment.kind === 'behind' ? 'bg-red-500' : 'bg-emerald-400'
                        }`}
                      />
                      <span>{hoveredSegment.tooltipText}</span>
                    </div>
                    <div className="text-[10px] text-slate-300 mt-0.5 truncate max-w-[200px]">
                      [{hoveredSegment.wbs}] {hoveredSegment.taskName}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Legend Footer */}
      <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-slate-100 border border-slate-300 inline-block" /> Chưa tới hạn thực hiện
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-blue-600 inline-block" /> Đạt tiến độ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-emerald-600 inline-block" /> Hoàn thành 100%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-red-500 inline-block" /> Chậm / Trễ hạn
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-0.5 h-3.5 bg-amber-500 inline-block" /> Mốc hôm nay
          </span>
          {showJaggedLine && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> Răng cưa chậm (gấp trái)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> Răng cưa vượt (gấp phải)
              </span>
            </>
          )}
        </div>
        <span className="font-mono-tabular text-slate-500 ml-auto">
          {tasks.length} đầu việc hiển thị từ dữ liệu tiến độ
        </span>
      </div>
    </div>
  );
};
