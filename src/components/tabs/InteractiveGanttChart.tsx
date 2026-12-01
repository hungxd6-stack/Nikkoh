import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, MoveHorizontal, ZoomIn, ZoomOut } from 'lucide-react';
import { ScheduleTask } from '../../types/nikkoh';
import { formatDateVN } from '../../utils/formatters';
import {
  applyGanttDragDelta,
  diffDays,
  GanttDragMode,
  getGanttTimelineDates,
  getTaskDurationDays,
} from '../../utils/calculations';

interface InteractiveGanttChartProps {
  tasks: ScheduleTask[];
  projectStart: string;
  projectEnd: string;
  canEditDates: boolean;
  highlightedTaskId?: string | null;
  onUpdateTaskDates: (taskId: string, plannedStart: string, plannedEnd: string) => void;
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
  canEditDates,
  highlightedTaskId,
  onUpdateTaskDates,
}) => {
  const [dayWidthPx, setDayWidthPx] = useState<number>(28); // 28px = daily detail, 16px = compact
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);

  const { timelineStart, dates } = getGanttTimelineDates(tasks, projectStart, projectEnd);
  const todayStr = new Date().toISOString().slice(0, 10);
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
            {canEditDates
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
            <div className="w-[340px] shrink-0 sticky left-0 z-20 bg-slate-50 border-r border-slate-200 px-4 py-2.5 flex items-center justify-between">
              <span>WBS · Đầu việc thi công</span>
              <span>Thời gian</span>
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

          {/* Task Rows */}
          <div className="divide-y divide-slate-100 relative">
            {tasks.map((task) => {
              const isDraggingThis = dragState?.taskId === task.id;
              const effectiveDates = isDraggingThis
                ? applyGanttDragDelta(
                    dragState.initialStart,
                    dragState.initialEnd,
                    dragState.mode,
                    dragState.deltaDays
                  )
                : { plannedStart: task.plannedStart, plannedEnd: task.plannedEnd };

              const startOffsetDays = diffDays(effectiveDates.plannedStart, timelineStart);
              const durationDays = getTaskDurationDays(
                effectiveDates.plannedStart,
                effectiveDates.plannedEnd
              );
              const leftPx = startOffsetDays * dayWidthPx;
              const widthPx = Math.max(dayWidthPx, durationDays * dayWidthPx);
              const isDelayed = task.actualProgress < task.plannedProgress;
              const isHighlighted = highlightedTaskId === task.id;

              return (
                <div
                  key={task.id}
                  id={`gantt-row-${task.id}`}
                  className={`flex items-stretch transition-colors ${
                    isHighlighted
                      ? 'bg-red-100/75'
                      : isDelayed
                      ? 'bg-red-50/40 hover:bg-red-50/70'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  {/* Sticky Left Column */}
                  <div
                    className={`w-[340px] shrink-0 sticky left-0 z-10 border-r border-slate-200 px-4 py-3 flex items-center justify-between gap-3 ${
                      isHighlighted ? 'bg-red-50' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate" title={task.name}>
                        <span className="font-mono-tabular text-slate-500 mr-1.5">{task.wbs}</span>
                        {task.name}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                        {formatDateVN(effectiveDates.plannedStart)} →{' '}
                        {formatDateVN(effectiveDates.plannedEnd)} · {durationDays} ngày
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-mono-tabular font-bold shrink-0 ${
                        task.actualProgress >= 100
                          ? 'text-emerald-700'
                          : isDelayed
                          ? 'text-red-600'
                          : 'text-slate-700'
                      }`}
                    >
                      {task.actualProgress}%
                    </span>
                  </div>

                  {/* Gantt Track Area */}
                  <div
                    className="relative flex items-center"
                    style={{ width: timelineWidthPx, minHeight: 52 }}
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

                    {/* Today Vertical Marker */}
                    {showTodayLine && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-amber-500/70 z-10 pointer-events-none"
                        style={{ left: todayOffsetDays * dayWidthPx + dayWidthPx / 2 }}
                      />
                    )}

                    {/* Draggable & Resizable Task Bar */}
                    <div
                      id={`gantt-bar-${task.id}`}
                      data-testid={`gantt-bar-${task.id}`}
                      onPointerDown={(e) => startDrag(e, task, 'move')}
                      role="group"
                      aria-label={`Thanh tiến độ ${task.name}, từ ${formatDateVN(
                        effectiveDates.plannedStart
                      )} đến ${formatDateVN(effectiveDates.plannedEnd)}`}
                      style={{
                        left: `${leftPx}px`,
                        width: `${widthPx}px`,
                      }}
                      className={`absolute h-7 rounded-md border flex items-center overflow-hidden transition-all z-10 ${
                        isDraggingThis
                          ? 'ring-2 ring-amber-500 shadow-md opacity-95'
                          : isHighlighted
                          ? 'ring-2 ring-red-600 shadow-md scale-[1.03]'
                          : 'shadow-xs'
                      } ${
                        isDelayed
                          ? 'bg-red-100 border-red-300'
                          : 'bg-slate-200 border-slate-300'
                      } ${canEditDates ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    >
                      {/* Actual Progress Fill */}
                      <div
                        className={`h-full transition-none pointer-events-none ${
                          task.actualProgress >= 100
                            ? 'bg-emerald-600'
                            : isDelayed
                            ? 'bg-red-500'
                            : 'bg-slate-800'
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
          </div>
        </div>
      </div>

      {/* Legend Footer */}
      <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-slate-800 inline-block" /> Đang đúng tiến độ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-emerald-600 inline-block" /> Đã hoàn thành 100%
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-red-500 inline-block" /> Chậm so với kế hoạch
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-0.5 h-3.5 bg-amber-500 inline-block" /> Mốc ngày hiện tại
          </span>
        </div>
        <span className="font-mono-tabular text-slate-500">
          {tasks.length} đầu việc hiển thị từ dữ liệu tiến độ
        </span>
      </div>
    </div>
  );
};
