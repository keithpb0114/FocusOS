import { useEffect, useState } from 'react';
import { ArrowRight, Check, Coffee, Pause, Play } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatTimerClock, type TaskNode } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

function findTaskNodeInTree(
  goals: ReadonlyArray<{
    stages: ReadonlyArray<{ tasks: readonly TaskNode[] }>;
    directTasks: readonly TaskNode[];
  }>,
  looseTasks: readonly TaskNode[],
  taskId: string,
): TaskNode | null {
  for (const goalNode of goals) {
    for (const stageNode of goalNode.stages) {
      const hit = stageNode.tasks.find((t) => t.task.id === taskId);
      if (hit) {
        return hit;
      }
    }
    const directHit = goalNode.directTasks.find((t) => t.task.id === taskId);
    if (directHit) {
      return directHit;
    }
  }
  return looseTasks.find((t) => t.task.id === taskId) ?? null;
}

export function FocusTimerView() {
  const {
    activeTimer,
    timerNowMs,
    goalTree,
    lastError,
    pendingTaskCompletionPromptTaskId,
    tickTimer,
    startStepTimer,
    startW2Split,
    pauseStepTimer,
    completeStep,
    exitTimerForNow,
    completeTask,
    dismissTaskCompletionPrompt,
    setActiveView,
  } = useAppStore(
    useShallow((s) => ({
      activeTimer: s.activeTimer,
      timerNowMs: s.timerNowMs,
      goalTree: s.goalTree,
      lastError: s.lastError,
      pendingTaskCompletionPromptTaskId: s.pendingTaskCompletionPromptTaskId,
      tickTimer: s.tickTimer,
      startStepTimer: s.startStepTimer,
      startW2Split: s.startW2Split,
      pauseStepTimer: s.pauseStepTimer,
      completeStep: s.completeStep,
      exitTimerForNow: s.exitTimerForNow,
      completeTask: s.completeTask,
      dismissTaskCompletionPrompt: s.dismissTaskCompletionPrompt,
      setActiveView: s.setActiveView,
    })),
  );

  const [trackedTimerTaskId, setTrackedTimerTaskId] = useState<string | null>(
    () => activeTimer?.taskId ?? null,
  );
  const [lastFocusedTaskId, setLastFocusedTaskId] = useState<string | null>(
    () => activeTimer?.taskId ?? null,
  );
  const [lastCompletedStepTitle, setLastCompletedStepTitle] = useState<string | null>(null);

  const currentTaskNode = activeTimer
    ? findTaskNodeInTree(goalTree.goals, goalTree.looseTasks, activeTimer.taskId)
    : null;
  const currentStep =
    activeTimer && currentTaskNode
      ? currentTaskNode.microSteps.find((s) => s.id === activeTimer.stepId) ?? null
      : null;

  useEffect(() => {
    if (activeTimer && currentStep) {
      setTrackedTimerTaskId(activeTimer.taskId);
      setLastFocusedTaskId(activeTimer.taskId);
      setLastCompletedStepTitle(currentStep.title);
    } else if (activeTimer) {
      setTrackedTimerTaskId(activeTimer.taskId);
    }
  }, [activeTimer, currentStep]);

  useEffect(() => {
    if (activeTimer?.status !== 'running') {
      return;
    }
    const timerId = window.setInterval(() => {
      tickTimer();
    }, 1000);
    return () => {
      window.clearInterval(timerId);
    };
  }, [activeTimer?.status, activeTimer?.stepId, tickTimer]);

  // 1. 正在计时或暂停中的单步极简聚焦视图
  if (activeTimer && currentStep && currentTaskNode) {
    const isRunning = activeTimer.status === 'running';
    const clockDisplay = formatTimerClock(activeTimer, timerNowMs);

    return (
      <section
        aria-label="单步正计时"
        className="mx-auto max-w-lg py-6 sm:py-12"
      >
        <div className={`${CALM_SURFACE_CLASSES.card} space-y-8 p-6 text-center sm:p-10`}>
          {lastError && (
            <p role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} px-3 py-2 text-sm`}>
              {lastError}
            </p>
          )}
          <div className="space-y-2">
            <span className={CALM_SURFACE_CLASSES.sageBadge}>
              {isRunning ? '正在专注这一步' : '已暂停 · 进度已保存'}
            </span>
            <p className="text-xs text-slate-500">{currentTaskNode.task.title}</p>
            <h2 className="text-xl font-medium leading-relaxed text-slate-800">
              {currentStep.title}
            </h2>
            <p className="text-xs text-slate-400">预计约 {currentStep.est_minutes} 分钟 · 轻松向上计时</p>
          </div>

          <div
            aria-live="off"
            className="py-2 text-5xl font-light tracking-wider text-slate-800 tabular-nums sm:text-6xl"
          >
            {clockDisplay}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
            {isRunning ? (
              <button
                type="button"
                onClick={() => {
                  void pauseStepTimer();
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium`}
              >
                <Pause className="h-4 w-4" aria-hidden="true" />
                <span>暂停</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void startStepTimer(activeTimer.stepId);
                }}
                className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium`}
              >
                <Play className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
                <span>继续</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                void completeStep(activeTimer.stepId);
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium`}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>完成这一步</span>
            </button>
          </div>

          <div className="flex flex-wrap justify-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => void startW2Split(currentStep.id)}
              className="text-xs font-medium text-[#355A48] hover:underline"
            >
              卡住了，帮我再拆细
            </button>
            <button
              type="button"
              onClick={() => {
                setTrackedTimerTaskId(null);
                setLastFocusedTaskId(null);
                setLastCompletedStepTitle(null);
                void exitTimerForNow();
              }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-700"
            >
              <Coffee className="h-3.5 w-3.5" aria-hidden="true" />
              <span>先做到这儿</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  // 2. 全部步骤已完成 → 温和询问是否标为任务完成（仅针对本计时视图追踪的任务，防止跨任务串台）
  const canShowTaskCompletionPrompt =
    pendingTaskCompletionPromptTaskId !== null &&
    (trackedTimerTaskId === null || pendingTaskCompletionPromptTaskId === trackedTimerTaskId);

  if (canShowTaskCompletionPrompt) {
    const promptTask = findTaskNodeInTree(
      goalTree.goals,
      goalTree.looseTasks,
      pendingTaskCompletionPromptTaskId,
    );
    return (
      <section aria-label="任务完成确认" className="mx-auto max-w-lg py-8">
        <div className={`${CALM_SURFACE_CLASSES.card} space-y-5 p-6 text-center sm:p-8`}>
          <span className={CALM_SURFACE_CLASSES.sageBadge}>这一组步骤都划掉啦</span>
          <h2 className="text-lg font-medium text-slate-800">
            要把任务「{promptTask?.task.title ?? '当前任务'}」也标记为已完成吗？
          </h2>
          <p className="text-sm text-slate-500">
            如果还想保留着补充其他步骤，选择「暂不」也没关系。
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setTrackedTimerTaskId(null);
                setLastFocusedTaskId(null);
                setLastCompletedStepTitle(null);
                dismissTaskCompletionPrompt();
                setActiveView('home');
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-sm`}
            >
              暂不
            </button>
            <button
              type="button"
              onClick={() => {
                const taskId = pendingTaskCompletionPromptTaskId;
                setTrackedTimerTaskId(null);
                setLastFocusedTaskId(null);
                setLastCompletedStepTitle(null);
                void completeTask(taskId).then(() => {
                  setActiveView('home');
                });
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} px-5 py-2 text-sm font-medium`}
            >
              标记任务已完成
            </button>
          </div>
        </div>
      </section>
    );
  }

  // 3. 刚完成当前步骤，同任务还有下一步时温和引导
  const lastTaskNode = lastFocusedTaskId
    ? findTaskNodeInTree(goalTree.goals, goalTree.looseTasks, lastFocusedTaskId)
    : null;
  const nextPendingStep = lastTaskNode?.microSteps.find((s) => s.status !== 'completed') ?? null;

  if (lastTaskNode && nextPendingStep) {
    return (
      <section aria-label="下一步引导" className="mx-auto max-w-lg py-8">
        <div className={`${CALM_SURFACE_CLASSES.card} space-y-5 p-6 text-center sm:p-8`}>
          <span className={CALM_SURFACE_CLASSES.sageBadge}>完成一小步</span>
          <h2 className="text-lg font-medium text-slate-800">
            已经完成了「{lastCompletedStepTitle ?? '上一步'}」
          </h2>
          <div className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4 text-left">
            <p className="text-xs text-slate-500">同任务「{lastTaskNode.task.title}」的下一小步：</p>
            <p className="mt-1 text-sm font-medium text-slate-800">{nextPendingStep.title}</p>
            <p className="mt-0.5 text-xs text-slate-400">预计 {nextPendingStep.est_minutes} 分钟</p>
          </div>

          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setTrackedTimerTaskId(null);
                setLastFocusedTaskId(null);
                setLastCompletedStepTitle(null);
                setActiveView('home');
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-sm`}
            >
              先休息一下，回清单
            </button>
            <button
              type="button"
              onClick={() => {
                void startStepTimer(nextPendingStep.id);
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium`}
            >
              <span>继续下一步</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    );
  }

  // 4. 默认温和空状态
  return (
    <section aria-label="单步正计时" className="mx-auto max-w-lg py-8">
      <div className={`${CALM_SURFACE_CLASSES.card} space-y-4 p-6 text-center sm:p-8`}>
        <h2 className="text-base font-medium text-slate-800">当前没有正在计时的步骤</h2>
        <p className="text-sm text-slate-500">
          回到清单或今日时段，挑选任意一小步就可以开始正计时。
        </p>
        <div>
          <button
            type="button"
            onClick={() => setActiveView('home')}
            className={`${CALM_SURFACE_CLASSES.primaryButton} px-5 py-2 text-sm font-medium`}
          >
            回到梳理与清单
          </button>
        </div>
      </div>
    </section>
  );
}
