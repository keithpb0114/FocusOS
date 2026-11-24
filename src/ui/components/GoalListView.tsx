import { useState } from 'react';
import {
  CalendarPlus,
  Check,
  Edit3,
  FileText,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatElapsedClock, type SlotType } from '../../domain';
import {
  getBackgroundSummaryStats,
  type GoalNode,
  type StageNode,
  type TaskNode,
} from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import {
  CALM_SURFACE_CLASSES,
  GOAL_STATUS_LABELS,
  MICRO_STEP_STATUS_LABELS,
  SLOT_LABELS,
  STAGE_STATUS_LABELS,
  TASK_STATUS_LABELS,
} from '../theme/tokens';

type PendingDeleteTarget =
  | { kind: 'goal'; id: string; title: string; childCount: number }
  | { kind: 'stage'; id: string; title: string; childCount: number }
  | { kind: 'task'; id: string; title: string; childCount: number };

interface TaskNodeCardProps {
  taskNode: TaskNode;
  showSummaryEditor?: boolean;
  onRequestDeleteTask: (taskNode: TaskNode) => void;
}

function TaskNodeCard({
  taskNode,
  showSummaryEditor = true,
  onRequestDeleteTask,
}: TaskNodeCardProps) {
  const {
    pendingTaskCompletionPromptTaskId,
    startStepTimer,
    startW2Split,
    startW2Expansion,
    completeStep,
    undoStepCompletion,
    completeTask,
    addMicroStep,
    renameTask,
    renameMicroStep,
    deleteMicroStep,
    updateTaskBackgroundSummary,
    addToTodaySchedule,
    dismissTaskCompletionPrompt,
    clearError,
  } = useAppStore(
    useShallow((s) => ({
      pendingTaskCompletionPromptTaskId: s.pendingTaskCompletionPromptTaskId,
      startStepTimer: s.startStepTimer,
      startW2Split: s.startW2Split,
      startW2Expansion: s.startW2Expansion,
      completeStep: s.completeStep,
      undoStepCompletion: s.undoStepCompletion,
      completeTask: s.completeTask,
      addMicroStep: s.addMicroStep,
      renameTask: s.renameTask,
      renameMicroStep: s.renameMicroStep,
      deleteMicroStep: s.deleteMicroStep,
      updateTaskBackgroundSummary: s.updateTaskBackgroundSummary,
      addToTodaySchedule: s.addToTodaySchedule,
      dismissTaskCompletionPrompt: s.dismissTaskCompletionPrompt,
      clearError: s.clearError,
    })),
  );

  const { task, microSteps } = taskNode;
  const [editingTaskTitle, setEditingTaskTitle] = useState(false);
  const [taskTitleInput, setTaskTitleInput] = useState(task.title);

  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryInput, setSummaryInput] = useState(task.background_summary);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [newStepTitle, setNewStepTitle] = useState('');
  const [newStepMinutes, setNewStepMinutes] = useState(5);

  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [stepTitleInput, setStepTitleInput] = useState('');
  const [stepMinutesInput, setStepMinutesInput] = useState(5);

  const [scheduleSlot, setScheduleSlot] = useState<SlotType>('morning');
  const [scheduleSavedHint, setScheduleSavedHint] = useState<string | null>(null);

  const summaryStats = getBackgroundSummaryStats(summaryInput);
  const allStepsCompleted =
    microSteps.length > 0 && microSteps.every((step) => step.status === 'completed');
  const showTaskCompletionPrompt =
    pendingTaskCompletionPromptTaskId === task.id &&
    task.status !== 'completed' &&
    allStepsCompleted;

  const handleSaveTaskTitle = async () => {
    const res = await renameTask(task.id, taskTitleInput);
    if (res.ok) {
      setEditingTaskTitle(false);
    }
  };

  const handleSaveSummary = async () => {
    const res = await updateTaskBackgroundSummary(task.id, summaryInput);
    if (res.ok) {
      setSummaryError(null);
      setEditingSummary(false);
    } else {
      setSummaryError(res.error);
      clearError();
    }
  };

  const handleStartStep = async (stepId: string) => {
    if (pendingTaskCompletionPromptTaskId) {
      dismissTaskCompletionPrompt();
    }
    await startStepTimer(stepId);
  };

  const handleAddStep = async () => {
    const res = await addMicroStep(task.id, newStepTitle, newStepMinutes);
    if (res.ok) {
      setNewStepTitle('');
      setNewStepMinutes(5);
    }
  };

  const handleScheduleTask = async () => {
    const block = await addToTodaySchedule(task.id, scheduleSlot);
    if (block) {
      setScheduleSavedHint(`已加入今日「${SLOT_LABELS[scheduleSlot]}」`);
    }
  };

  return (
    <div className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4 space-y-3">
      {/* 任务标题与操作 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {editingTaskTitle ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="编辑任务名称"
                value={taskTitleInput}
                onChange={(e) => setTaskTitleInput(e.target.value)}
                className={`${CALM_SURFACE_CLASSES.input} max-w-sm`}
              />
              <button
                type="button"
                onClick={() => {
                  void handleSaveTaskTitle();
                }}
                className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1.5 text-xs`}
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => {
                  setTaskTitleInput(task.title);
                  setEditingTaskTitle(false);
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
              >
                取消
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-medium text-slate-800">{task.title}</h4>
              <span
                className={
                  task.status === 'completed'
                    ? CALM_SURFACE_CLASSES.sageBadge
                    : CALM_SURFACE_CLASSES.neutralBadge
                }
              >
                {TASK_STATUS_LABELS[task.status]}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!editingTaskTitle && task.status === 'pending_split' && (
            <button
              type="button"
              aria-label={`AI 帮我拆步骤：${task.title}`}
              onClick={() => void startW2Expansion('task', task.id)}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-2.5 py-1 text-xs font-medium`}
            >
              AI 帮我拆步骤
            </button>
          )}
          {!editingTaskTitle && (
            <button
              type="button"
              aria-label={`重命名任务 ${task.title}`}
              onClick={() => {
                setTaskTitleInput(task.title);
                setEditingTaskTitle(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
            >
              <Edit3 className="h-3 w-3" aria-hidden="true" />
              <span>重命名</span>
            </button>
          )}
          <button
            type="button"
            aria-label={`删除任务 ${task.title}`}
            onClick={() => onRequestDeleteTask(taskNode)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-500 hover:bg-[#F5F3EE]"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>删除任务</span>
          </button>
        </div>
      </div>

      {/* 背景摘要查看与编辑（支持零散任务与常规任务） */}
      {showSummaryEditor && (
        <div className="rounded-xl border border-[#E7E5E0] bg-white/80 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
              <FileText className="h-3.5 w-3.5 text-[#4F7A65]" aria-hidden="true" />
              <span>目标背景摘要</span>
            </span>
            {!editingSummary && (
              <button
                type="button"
                onClick={() => {
                  setSummaryInput(task.background_summary);
                  setSummaryError(null);
                  clearError();
                  setEditingSummary(true);
                }}
                className="text-xs text-[#355A48] hover:underline"
              >
                编辑摘要
              </button>
            )}
          </div>

          {editingSummary ? (
            <div className="mt-2 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>记录任务背景或核心约束</span>
                <span className={summaryStats.isOverLimit ? 'font-medium text-[#92400E]' : ''}>
                  {summaryStats.length} / {summaryStats.maxLength} 字
                </span>
              </div>
              <textarea
                rows={2}
                aria-label={`编辑任务 ${task.title} 的目标背景摘要`}
                value={summaryInput}
                onChange={(e) => setSummaryInput(e.target.value)}
                className={CALM_SURFACE_CLASSES.input}
              />
              {summaryError && <p className="text-xs text-[#92400E]">{summaryError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleSaveSummary();
                  }}
                  className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1 text-xs`}
                >
                  保存摘要
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSummaryInput(task.background_summary);
                    setSummaryError(null);
                    clearError();
                    setEditingSummary(false);
                  }}
                  className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1 text-xs`}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-1 leading-relaxed text-slate-500">
              {task.background_summary.trim().length > 0
                ? task.background_summary
                : '暂无背景摘要'}
            </p>
          )}
        </div>
      )}

      {/* 最小步骤列表 */}
      {microSteps.length === 0 ? (
        <p className="text-xs text-slate-500">
          当前还没有具体步骤，可以在下方直接补充第一小步（离线也完全可用）。
        </p>
      ) : (
        <ul className="space-y-2">
          {microSteps.map((step) => {
            const isCompleted = step.status === 'completed';
            const isPausedOrStarted = step.status === 'paused' || step.elapsed_seconds > 0;
            const isEditing = editingStepId === step.id;

            return (
              <li
                key={step.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E5E0] bg-white px-3 py-2.5 text-sm"
              >
                {isEditing ? (
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="编辑步骤内容"
                      value={stepTitleInput}
                      onChange={(e) => setStepTitleInput(e.target.value)}
                      className={`${CALM_SURFACE_CLASSES.input} min-w-[180px] flex-1`}
                    />
                    <input
                      type="number"
                      min={1}
                      max={180}
                      aria-label="编辑预计分钟"
                      value={stepMinutesInput}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        setStepMinutesInput(Number.isFinite(val) && val >= 1 ? val : 1);
                      }}
                      className="w-16 rounded-xl border border-[#E7E5E0] px-2 py-1.5 text-center text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void renameMicroStep(step.id, stepTitleInput, stepMinutesInput).then(
                          (res) => {
                            if (res.ok) {
                              setEditingStepId(null);
                            }
                          },
                        );
                      }}
                      className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1 text-xs`}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingStepId(null)}
                      className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1 text-xs`}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm ${
                            isCompleted ? 'text-slate-400 line-through' : 'text-slate-800'
                          }`}
                        >
                          {step.title}
                        </span>
                        <span className={CALM_SURFACE_CLASSES.neutralBadge}>
                          {MICRO_STEP_STATUS_LABELS[step.status]}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        预计 {step.est_minutes} 分钟
                        {step.elapsed_seconds > 0 &&
                          ` · 已投入 ${formatElapsedClock(step.elapsed_seconds)}`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isCompleted ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void handleStartStep(step.id);
                            }}
                            className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium`}
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>{isPausedOrStarted ? '继续这一步' : '开始这一步'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void completeStep(step.id);
                            }}
                            className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs`}
                          >
                            <Check className="h-3 w-3 text-[#4F7A65]" aria-hidden="true" />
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

                      <button
                        type="button"
                        aria-label={`编辑步骤 ${step.title}`}
                        onClick={() => {
                          setEditingStepId(step.id);
                          setStepTitleInput(step.title);
                          setStepMinutesInput(step.est_minutes);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-[#F5F3EE] hover:text-slate-600"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        aria-label={`删除步骤 ${step.title}`}
                        onClick={() => {
                          void deleteMicroStep(step.id);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-[#F5F3EE] hover:text-slate-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* 全部步骤勾完后温和提示是否标记任务已完成 */}
      {showTaskCompletionPrompt && (
        <div
          role="region"
          aria-label={`任务完成确认 ${task.title}`}
          className={`${CALM_SURFACE_CLASSES.softPanel} flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs`}
        >
          <div className="space-y-0.5">
            <p className="font-medium text-slate-800">
              这一组步骤都划掉啦，要把任务「{task.title}」也标记为已完成吗？
            </p>
            <p className="text-slate-500">
              如果还想保留着补充其他步骤，选择「暂不」也没关系。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={dismissTaskCompletionPrompt}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
            >
              暂不
            </button>
            <button
              type="button"
              onClick={() => {
                void completeTask(task.id);
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1.5 text-xs font-medium`}
            >
              标记任务已完成
            </button>
          </div>
        </div>
      )}

      {/* 离线手工新增最小步骤 */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          type="text"
          aria-label={`为 ${task.title} 新增步骤`}
          value={newStepTitle}
          onChange={(e) => setNewStepTitle(e.target.value)}
          placeholder="手工补一小步，例如：打开文档写下 3 行提纲"
          className={`${CALM_SURFACE_CLASSES.input} min-w-[200px] flex-1 bg-white`}
        />
        <input
          type="number"
          min={1}
          max={180}
          aria-label={`新增步骤预计分钟`}
          value={newStepMinutes}
          onChange={(e) => {
            const val = Number.parseInt(e.target.value, 10);
            setNewStepMinutes(Number.isFinite(val) && val >= 1 ? val : 5);
          }}
          className="w-16 rounded-xl border border-[#E7E5E0] bg-white px-2 py-2 text-center text-xs text-slate-700"
        />
        <button
          type="button"
          onClick={() => {
            void handleAddStep();
          }}
          className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-3 py-2 text-xs`}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>添加步骤</span>
        </button>
      </div>

      {/* 排入今日时段 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E5E0] pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={`选择 ${task.title} 的今日时段`}
            value={scheduleSlot}
            onChange={(e) => setScheduleSlot(e.target.value as SlotType)}
            className="rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-700"
          >
            <option value="morning">上午</option>
            <option value="afternoon">下午</option>
            <option value="evening">晚上</option>
          </select>
          <button
            type="button"
            onClick={() => {
              void handleScheduleTask();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-[#F5F3EE]"
          >
            <CalendarPlus className="h-3.5 w-3.5 text-[#4F7A65]" aria-hidden="true" />
            <span>加入今日时段</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scheduleSavedHint && <span className="text-[#355A48]">{scheduleSavedHint}</span>}
          {task.status !== 'completed' && !showTaskCompletionPrompt && (
            <button
              type="button"
              onClick={() => {
                void completeTask(task.id);
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs`}
            >
              <Check className="h-3.5 w-3.5 text-[#4F7A65]" aria-hidden="true" />
              <span>完成任务</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface GoalCardItemProps {
  goalNode: GoalNode;
  onRequestDeleteGoal: (goalNode: GoalNode) => void;
  onRequestDeleteStage: (stageNode: StageNode) => void;
  onRequestDeleteTask: (taskNode: TaskNode) => void;
}

function GoalCardItem({
  goalNode,
  onRequestDeleteGoal,
  onRequestDeleteStage,
  onRequestDeleteTask,
}: GoalCardItemProps) {
  const { renameGoal, renameStage, updateGoalBackgroundSummary, clearError, startW2Expansion } = useAppStore(
    useShallow((s) => ({
      renameGoal: s.renameGoal,
      renameStage: s.renameStage,
      updateGoalBackgroundSummary: s.updateGoalBackgroundSummary,
      clearError: s.clearError,
      startW2Expansion: s.startW2Expansion,
    })),
  );

  const { goal, stages, directTasks } = goalNode;
  const [editingGoalTitle, setEditingGoalTitle] = useState(false);
  const [goalTitleInput, setGoalTitleInput] = useState(goal.title);

  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryInput, setSummaryInput] = useState(goal.background_summary);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [stageTitleInput, setStageTitleInput] = useState('');
  const [stageDoneInput, setStageDoneInput] = useState('');

  const summaryStats = getBackgroundSummaryStats(summaryInput);

  return (
    <article className={`${CALM_SURFACE_CLASSES.card} space-y-4 p-5`}>
      {/* 目标头 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E7E5E0] pb-3.5">
        <div className="min-w-0 flex-1 space-y-1">
          {editingGoalTitle ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="编辑目标名称"
                value={goalTitleInput}
                onChange={(e) => setGoalTitleInput(e.target.value)}
                className={`${CALM_SURFACE_CLASSES.input} max-w-md`}
              />
              <button
                type="button"
                onClick={() => {
                  void renameGoal(goal.id, goalTitleInput).then((res) => {
                    if (res.ok) setEditingGoalTitle(false);
                  });
                }}
                className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1.5 text-xs`}
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => {
                  setGoalTitleInput(goal.title);
                  setEditingGoalTitle(false);
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
              >
                取消
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-medium text-slate-800">{goal.title}</h3>
              <span className={CALM_SURFACE_CLASSES.sageBadge}>
                {GOAL_STATUS_LABELS[goal.status]}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!editingGoalTitle && (
            <button
              type="button"
              aria-label={`重命名目标 ${goal.title}`}
              onClick={() => {
                setGoalTitleInput(goal.title);
                setEditingGoalTitle(true);
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs`}
            >
              <Edit3 className="h-3 w-3" aria-hidden="true" />
              <span>重命名</span>
            </button>
          )}
          <button
            type="button"
            aria-label={`删除目标 ${goal.title}`}
            onClick={() => onRequestDeleteGoal(goalNode)}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-500`}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>删除目标</span>
          </button>
        </div>
      </div>

      {/* 目标背景摘要 */}
      <div className="rounded-xl border border-[#E7E5E0] bg-[#FAF9F6] p-3.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-slate-600">
            <FileText className="h-3.5 w-3.5 text-[#4F7A65]" aria-hidden="true" />
            <span>目标背景摘要</span>
          </span>
          {!editingSummary && (
            <button
              type="button"
              onClick={() => {
                setSummaryInput(goal.background_summary);
                setSummaryError(null);
                clearError();
                setEditingSummary(true);
              }}
              className="text-xs text-[#355A48] hover:underline"
            >
              编辑摘要
            </button>
          )}
        </div>

        {editingSummary ? (
          <div className="mt-2 space-y-2">
            <div className="flex items-center justify-between text-slate-500">
              <span>保存目标的核心背景与当前边界</span>
              <span className={summaryStats.isOverLimit ? 'font-medium text-[#92400E]' : ''}>
                {summaryStats.length} / {summaryStats.maxLength} 字
              </span>
            </div>
            <textarea
              rows={3}
              aria-label={`编辑目标 ${goal.title} 的目标背景摘要`}
              value={summaryInput}
              onChange={(e) => setSummaryInput(e.target.value)}
              className={CALM_SURFACE_CLASSES.input}
            />
            {summaryError && <p className="text-xs text-[#92400E]">{summaryError}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  void updateGoalBackgroundSummary(goal.id, summaryInput).then((res) => {
                    if (res.ok) {
                      setSummaryError(null);
                      setEditingSummary(false);
                    } else {
                      setSummaryError(res.error);
                      clearError();
                    }
                  });
                }}
                className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1.5 text-xs`}
              >
                保存摘要
              </button>
              <button
                type="button"
                onClick={() => {
                  setSummaryInput(goal.background_summary);
                  setSummaryError(null);
                  clearError();
                  setEditingSummary(false);
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
              >
                取消
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-1.5 leading-relaxed text-slate-600">
            {goal.background_summary.trim().length > 0
              ? goal.background_summary
              : '暂无目标背景摘要，可随时补充。'}
          </p>
        )}
      </div>

      {/* 阶段树 */}
      <div className="space-y-3">
        {stages.map((stageNode) => {
          const { stage, tasks } = stageNode;
          const isEditingStage = editingStageId === stage.id;
          return (
            <div
              key={stage.id}
              className="rounded-2xl border border-[#E7E5E0] bg-white p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                {isEditingStage ? (
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="编辑阶段名称"
                      value={stageTitleInput}
                      onChange={(e) => setStageTitleInput(e.target.value)}
                      className={`${CALM_SURFACE_CLASSES.input} min-w-[160px] flex-1`}
                    />
                    <input
                      type="text"
                      aria-label="编辑阶段完成标志"
                      value={stageDoneInput}
                      onChange={(e) => setStageDoneInput(e.target.value)}
                      className={`${CALM_SURFACE_CLASSES.input} min-w-[160px] flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void renameStage(stage.id, stageTitleInput, stageDoneInput).then((res) => {
                          if (res.ok) setEditingStageId(null);
                        });
                      }}
                      className={`${CALM_SURFACE_CLASSES.primaryButton} px-3 py-1.5 text-xs`}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingStageId(null)}
                      className={`${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-1.5 text-xs`}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-800">{stage.title}</span>
                      <span
                        className={
                          stage.status === 'active'
                            ? CALM_SURFACE_CLASSES.sageBadge
                            : CALM_SURFACE_CLASSES.neutralBadge
                        }
                      >
                        {STAGE_STATUS_LABELS[stage.status]}
                      </span>
                    </div>
                    {stage.done_signal && (
                      <p className="text-xs text-slate-500">完成标志：{stage.done_signal}</p>
                    )}
                  </div>
                )}

                {!isEditingStage && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {stage.status === 'unexpanded' && (
                      <button
                        type="button"
                        aria-label={`AI 展开本阶段：${stage.title}`}
                        onClick={() => void startW2Expansion('stage', stage.id)}
                        className={`${CALM_SURFACE_CLASSES.secondaryButton} px-2.5 py-1 text-xs font-medium`}
                      >
                        AI 展开本阶段
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`编辑阶段 ${stage.title}`}
                      onClick={() => {
                        setEditingStageId(stage.id);
                        setStageTitleInput(stage.title);
                        setStageDoneInput(stage.done_signal);
                      }}
                      className="rounded-lg border border-[#E7E5E0] px-2 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      aria-label={`删除阶段 ${stage.title}`}
                      onClick={() => onRequestDeleteStage(stageNode)}
                      className="rounded-lg border border-[#E7E5E0] px-2 py-1 text-xs text-slate-500 hover:bg-[#F5F3EE]"
                    >
                      删除阶段
                    </button>
                  </div>
                )}
              </div>

              {tasks.length > 0 ? (
                <div className="space-y-2.5">
                  {tasks.map((taskNode) => (
                    <TaskNodeCard
                      key={taskNode.task.id}
                      taskNode={taskNode}
                      showSummaryEditor={false}
                      onRequestDeleteTask={onRequestDeleteTask}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  此阶段当前为「{STAGE_STATUS_LABELS[stage.status]}」，等你专注推进到这里再拆分即可。
                </p>
              )}
            </div>
          );
        })}

        {directTasks.map((taskNode) => (
          <TaskNodeCard
            key={taskNode.task.id}
            taskNode={taskNode}
            onRequestDeleteTask={onRequestDeleteTask}
          />
        ))}
      </div>
    </article>
  );
}

export function GoalListView() {
  const { goalTree, lastError, clearError, deleteGoal, deleteStage, deleteTask } = useAppStore(
    useShallow((s) => ({
      goalTree: s.goalTree,
      lastError: s.lastError,
      clearError: s.clearError,
      deleteGoal: s.deleteGoal,
      deleteStage: s.deleteStage,
      deleteTask: s.deleteTask,
    })),
  );

  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);

  const handleRequestDeleteGoal = (goalNode: GoalNode) => {
    const childCount = goalNode.stages.length + goalNode.directTasks.length;
    if (childCount > 0) {
      setPendingDelete({
        kind: 'goal',
        id: goalNode.goal.id,
        title: goalNode.goal.title,
        childCount,
      });
      return;
    }
    void deleteGoal(goalNode.goal.id);
  };

  const handleRequestDeleteStage = (stageNode: StageNode) => {
    const childCount = stageNode.tasks.length;
    if (childCount > 0) {
      setPendingDelete({
        kind: 'stage',
        id: stageNode.stage.id,
        title: stageNode.stage.title,
        childCount,
      });
      return;
    }
    void deleteStage(stageNode.stage.id);
  };

  const handleRequestDeleteTask = (taskNode: TaskNode) => {
    const childCount = taskNode.microSteps.length;
    if (childCount > 0) {
      setPendingDelete({
        kind: 'task',
        id: taskNode.task.id,
        title: taskNode.task.title,
        childCount,
      });
      return;
    }
    void deleteTask(taskNode.task.id);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) {
      return;
    }
    const target = pendingDelete;
    setPendingDelete(null);

    if (target.kind === 'goal') {
      await deleteGoal(target.id);
    } else if (target.kind === 'stage') {
      await deleteStage(target.id);
    } else {
      await deleteTask(target.id);
    }
  };

  const isEmpty = goalTree.goals.length === 0 && goalTree.looseTasks.length === 0;

  return (
    <section aria-label="目标与步骤清单" className="space-y-6">
      {lastError && (
        <div
          role="alert"
          className={`${CALM_SURFACE_CLASSES.gentleNotice} flex items-center justify-between gap-3 px-4 py-3 text-sm`}
        >
          <span>{lastError}</span>
          <button
            type="button"
            onClick={clearError}
            className="rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-600"
          >
            知道了
          </button>
        </div>
      )}

      {isEmpty ? (
        <div className={`${CALM_SURFACE_CLASSES.card} p-8 text-center`}>
          <p className="text-sm font-medium text-slate-700">当前还没有保存的目标或待办步骤</p>
          <p className="mt-1.5 text-xs text-slate-500">
            可以从上面的三个入口挑一个开始梳理；即使在离线状态，已有记录也会完整保存在本机。
          </p>
        </div>
      ) : (
        <>
          {goalTree.goals.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-medium text-slate-800">长期大目标</h2>
                <span className="text-xs text-slate-500">共 {goalTree.goals.length} 项</span>
              </div>
              <div className="space-y-4">
                {goalTree.goals.map((goalNode) => (
                  <GoalCardItem
                    key={goalNode.goal.id}
                    goalNode={goalNode}
                    onRequestDeleteGoal={handleRequestDeleteGoal}
                    onRequestDeleteStage={handleRequestDeleteStage}
                    onRequestDeleteTask={handleRequestDeleteTask}
                  />
                ))}
              </div>
            </div>
          )}

          {goalTree.looseTasks.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-medium text-slate-800">日常零散</h2>
                <span className="text-xs text-slate-500">共 {goalTree.looseTasks.length} 项</span>
              </div>
              <div className={`${CALM_SURFACE_CLASSES.card} space-y-3 p-4 sm:p-5`}>
                {goalTree.looseTasks.map((taskNode) => (
                  <TaskNodeCard
                    key={taskNode.task.id}
                    taskNode={taskNode}
                    showSummaryEditor
                    onRequestDeleteTask={handleRequestDeleteTask}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* 含子节点删除二次确认弹窗 */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-confirm-title"
            className="w-full max-w-md rounded-2xl border border-[#E7E5E0] bg-white p-6 shadow-sm"
          >
            <h3 id="delete-confirm-title" className="text-base font-medium text-slate-800">
              确认删除「{pendingDelete.title}」吗？
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              该条目下还包含 {pendingDelete.childCount} 项下属内容，删除后会一并移除且无法恢复。
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-sm`}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleConfirmDelete();
                }}
                className="rounded-xl bg-[#92400E] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
