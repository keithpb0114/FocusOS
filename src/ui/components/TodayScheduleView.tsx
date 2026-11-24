import { useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronUp, Play, Plus, RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatElapsedClock, type SlotType } from '../../domain';
import { SLOT_DISPLAY_ORDER, type TaskNode } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import {
  CALM_SURFACE_CLASSES,
  MICRO_STEP_STATUS_LABELS,
  SCHEDULE_STATUS_LABELS,
  SLOT_LABELS,
} from '../theme/tokens';

interface FlattenedTaskOption {
  taskNode: TaskNode;
  groupLabel: string;
}

function flattenGoalTreeTasks(
  goals: ReadonlyArray<{
    goal: { title: string };
    stages: ReadonlyArray<{ tasks: readonly TaskNode[] }>;
    directTasks: readonly TaskNode[];
  }>,
  looseTasks: readonly TaskNode[],
): FlattenedTaskOption[] {
  const result: FlattenedTaskOption[] = [];
  for (const goalNode of goals) {
    for (const stageNode of goalNode.stages) {
      for (const taskNode of stageNode.tasks) {
        result.push({ taskNode, groupLabel: goalNode.goal.title });
      }
    }
    for (const taskNode of goalNode.directTasks) {
      result.push({ taskNode, groupLabel: goalNode.goal.title });
    }
  }
  for (const taskNode of looseTasks) {
    result.push({ taskNode, groupLabel: '日常零散' });
  }
  return result;
}

export function TodayScheduleView() {
  const {
    todayDate,
    todayScheduleBlocks,
    goalTree,
    lastError,
    pendingTaskCompletionPromptTaskId,
    addToTodaySchedule,
    completeScheduleBlock,
    startStepTimer,
    startW2Split,
    startW2Expansion,
    completeStep,
    undoStepCompletion,
    completeTask,
    dismissTaskCompletionPrompt,
    setActiveView,
  } = useAppStore(
    useShallow((s) => ({
      todayDate: s.todayDate,
      todayScheduleBlocks: s.todayScheduleBlocks,
      goalTree: s.goalTree,
      lastError: s.lastError,
      pendingTaskCompletionPromptTaskId: s.pendingTaskCompletionPromptTaskId,
      addToTodaySchedule: s.addToTodaySchedule,
      completeScheduleBlock: s.completeScheduleBlock,
      startStepTimer: s.startStepTimer,
      startW2Split: s.startW2Split,
      startW2Expansion: s.startW2Expansion,
      completeStep: s.completeStep,
      undoStepCompletion: s.undoStepCompletion,
      completeTask: s.completeTask,
      dismissTaskCompletionPrompt: s.dismissTaskCompletionPrompt,
      setActiveView: s.setActiveView,
    })),
  );

  const allTasks = flattenGoalTreeTasks(goalTree.goals, goalTree.looseTasks);
  const promptTask = pendingTaskCompletionPromptTaskId
    ? allTasks.find((t) => {
        const { task, microSteps } = t.taskNode;
        return (
          task.id === pendingTaskCompletionPromptTaskId &&
          task.status !== 'completed' &&
          microSteps.length > 0 &&
          microSteps.every((step) => step.status === 'completed')
        );
      }) ?? null
    : null;
  const [selectedTaskId, setSelectedTaskId] = useState<string>(allTasks[0]?.taskNode.task.id ?? '');
  const [selectedSlot, setSelectedSlot] = useState<SlotType>('morning');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [collapsedBlocks, setCollapsedBlocks] = useState<Record<string, boolean>>({});

  const effectiveTaskId =
    allTasks.some((t) => t.taskNode.task.id === selectedTaskId)
      ? selectedTaskId
      : allTasks[0]?.taskNode.task.id ?? '';

  const handleAddBlock = async () => {
    if (!effectiveTaskId) {
      return;
    }
    await addToTodaySchedule(effectiveTaskId, selectedSlot, {
      startTime: selectedSlot === 'custom' && startTime.trim() ? startTime.trim() : null,
      endTime: selectedSlot === 'custom' && endTime.trim() ? endTime.trim() : null,
    });
  };

  const handleStartStep = async (stepId: string) => {
    if (pendingTaskCompletionPromptTaskId) {
      dismissTaskCompletionPrompt();
    }
    await startStepTimer(stepId);
  };

  return (
    <section aria-label="今日时段" className="space-y-6">
      {lastError && (
        <p role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} px-3 py-2 text-sm`}>
          {lastError}
        </p>
      )}
      {/* 顶部说明与快速排入 */}
      <div className={`${CALM_SURFACE_CLASSES.card} space-y-4 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-[#4F7A65]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-medium text-slate-800">今日时段 · {todayDate}</h2>
              <p className="text-xs text-slate-500">
                按上午、下午、晚上轻轻放几件事，随时可开始，没有过期压力
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveView('home')}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
          >
            回到梳理与清单
          </button>
        </div>

        {allTasks.length > 0 && (
          <div className="flex flex-wrap items-end gap-2.5 rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-3.5">
            <div className="min-w-[200px] flex-1 space-y-1">
              <label htmlFor="schedule-task-select" className="block text-xs text-slate-500">
                选择要放进今天的任务
              </label>
              <select
                id="schedule-task-select"
                value={effectiveTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className={CALM_SURFACE_CLASSES.input}
              >
                {allTasks.map(({ taskNode, groupLabel }) => (
                  <option key={taskNode.task.id} value={taskNode.task.id}>
                    {groupLabel} · {taskNode.task.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="schedule-slot-select" className="block text-xs text-slate-500">
                时段
              </label>
              <select
                id="schedule-slot-select"
                value={selectedSlot}
                onChange={(e) => setSelectedSlot(e.target.value as SlotType)}
                className={CALM_SURFACE_CLASSES.input}
              >
                {SLOT_DISPLAY_ORDER.map((slot) => (
                  <option key={slot} value={slot}>
                    {SLOT_LABELS[slot]}
                  </option>
                ))}
              </select>
            </div>

            {selectedSlot === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="开始时间"
                  placeholder="09:30"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-20 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-2 text-xs"
                />
                <span className="text-xs text-slate-400">-</span>
                <input
                  type="text"
                  aria-label="结束时间"
                  placeholder="10:30"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-20 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-2 text-xs"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                void handleAddBlock();
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>加入今日时段</span>
            </button>
          </div>
        )}
      </div>

      {/* 全部步骤完成后单实例温和确认 */}
      {promptTask && (
        <div
          role="region"
          aria-label="任务完成确认"
          className={`${CALM_SURFACE_CLASSES.softPanel} flex flex-wrap items-center justify-between gap-3 p-4 text-xs`}
        >
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-slate-800">
              要把任务「{promptTask.taskNode.task.title}」也标记为已完成吗？
            </p>
            <p className="text-slate-500">
              如果还想保留着补充其他步骤，选择「暂不」也没关系。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={dismissTaskCompletionPrompt}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3.5 py-1.5 text-xs`}
            >
              暂不
            </button>
            <button
              type="button"
              onClick={() => {
                void completeTask(promptTask.taskNode.task.id);
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} px-4 py-1.5 text-xs font-medium`}
            >
              标记任务已完成
            </button>
          </div>
        </div>
      )}

      {/* 严格按 SLOT_DISPLAY_ORDER 排序渲染：上午 -> 下午 -> 晚上 -> 自定义 */}
      <div className="space-y-4">
        {SLOT_DISPLAY_ORDER.map((slot) => {
          const blocks = todayScheduleBlocks.filter((b) => b.slot_type === slot);
          return (
            <section
              key={slot}
              data-slot-section={slot}
              aria-label={SLOT_LABELS[slot]}
              className={`${CALM_SURFACE_CLASSES.card} space-y-3 p-5`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-slate-800">{SLOT_LABELS[slot]}</h3>
                <span className="text-xs text-slate-400">{blocks.length} 项安排</span>
              </div>

              {blocks.length === 0 ? (
                <p className="text-xs text-slate-400">
                  {slot === 'custom'
                    ? '暂无自定义时段安排'
                    : `这个${SLOT_LABELS[slot]}暂时留白，随时可以从上方或清单放一件事进来。`}
                </p>
              ) : (
                <div className="space-y-3">
                  {blocks.map((block) => {
                    const matched = allTasks.find((t) => t.taskNode.task.id === block.task_id);
                    const taskNode = matched?.taskNode;
                    const isExpanded = !(collapsedBlocks[block.id] ?? false);

                    return (
                      <div
                        key={block.id}
                        className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-slate-800">
                                {taskNode?.task.title ?? '关联任务'}
                              </span>
                              <span
                                className={
                                  block.status === 'completed'
                                    ? CALM_SURFACE_CLASSES.sageBadge
                                    : CALM_SURFACE_CLASSES.neutralBadge
                                }
                              >
                                {SCHEDULE_STATUS_LABELS[block.status]}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500">
                              {matched?.groupLabel ?? '日常零散'}
                              {(block.start_time || block.end_time) &&
                                ` · ${block.start_time ?? ''} - ${block.end_time ?? ''}`}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {taskNode?.task.status === 'pending_split' && (
                              <button
                                type="button"
                                aria-label={`AI 帮我拆步骤：${taskNode.task.title}`}
                                onClick={() => void startW2Expansion('task', taskNode.task.id)}
                                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-2.5 py-1 text-xs font-medium`}
                              >
                                AI 帮我拆步骤
                              </button>
                            )}
                            {taskNode && taskNode.microSteps.length > 0 && (
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                onClick={() =>
                                  setCollapsedBlocks((prev) => ({
                                    ...prev,
                                    [block.id]: isExpanded,
                                  }))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
                              >
                                <span>{isExpanded ? '收起步骤' : '展开步骤'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}

                            {block.status !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => {
                                  void completeScheduleBlock(block.id);
                                }}
                                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-3 py-1 text-xs`}
                              >
                                <Check className="h-3.5 w-3.5 text-[#4F7A65]" aria-hidden="true" />
                                <span>完成此时段</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {taskNode && isExpanded && taskNode.microSteps.length > 0 && (
                          <ul className="space-y-2 border-t border-[#E7E5E0] pt-3">
                            {taskNode.microSteps.map((step) => {
                              const isStepDone = step.status === 'completed';
                              const isStarted =
                                step.status === 'paused' || step.elapsed_seconds > 0;
                              return (
                                <li
                                  key={step.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E5E0] bg-white px-3 py-2 text-xs"
                                >
                                  <div className="space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span
                                        className={`text-sm ${
                                          isStepDone
                                            ? 'text-slate-400 line-through'
                                            : 'text-slate-800'
                                        }`}
                                      >
                                        {step.title}
                                      </span>
                                      <span className={CALM_SURFACE_CLASSES.neutralBadge}>
                                        {MICRO_STEP_STATUS_LABELS[step.status]}
                                      </span>
                                    </div>
                                    <p className="text-slate-400">
                                      预计 {step.est_minutes} 分钟
                                      {step.elapsed_seconds > 0 &&
                                        ` · 已投入 ${formatElapsedClock(step.elapsed_seconds)}`}
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {!isStepDone ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            void handleStartStep(step.id);
                                          }}
                                          className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium`}
                                        >
                                          <Play className="h-3 w-3" aria-hidden="true" />
                                          <span>{isStarted ? '继续这一步' : '开始这一步'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            void completeStep(step.id);
                                          }}
                                          className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs`}
                                        >
                                          <Check
                                            className="h-3 w-3 text-[#4F7A65]"
                                            aria-hidden="true"
                                          />
                                          <span>完成</span>
                                        </button>
                                        <button
                                          type="button"
                                          aria-label={`再拆细：${step.title}`}
                                          onClick={() => void startW2Split(step.id)}
                                          className={`${CALM_SURFACE_CLASSES.secondaryButton} px-2.5 py-1 text-xs`}
                                        >
                                          再拆细
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void undoStepCompletion(step.id);
                                        }}
                                        className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs`}
                                      >
                                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                        <span>撤销完成</span>
                                      </button>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
