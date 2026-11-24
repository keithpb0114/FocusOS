import { AlertCircle, Plus, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { ACTION_MAX_MICRO_STEPS, ACTION_MAX_TASKS, getBackgroundSummaryStats } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

export function ActionCardView() {
  const {
    actionDraft,
    w1Session,
    isCommittingDraft,
    draftValidationError,
    actionDraftVerbHints,
    updateActionTaskTitle,
    addActionTask,
    removeActionTask,
    addDraftMicroStep,
    updateDraftMicroStep,
    removeDraftMicroStep,
    startW2DraftSplit,
    updateActionDraftSummary,
    commitActionCard,
    cancelActiveDraft,
  } = useAppStore(
    useShallow((s) => ({
      actionDraft: s.actionDraft,
      w1Session: s.w1Session,
      isCommittingDraft: s.isCommittingDraft,
      draftValidationError: s.draftValidationError,
      actionDraftVerbHints: s.actionDraftVerbHints,
      updateActionTaskTitle: s.updateActionTaskTitle,
      addActionTask: s.addActionTask,
      removeActionTask: s.removeActionTask,
      addDraftMicroStep: s.addDraftMicroStep,
      updateDraftMicroStep: s.updateDraftMicroStep,
      removeDraftMicroStep: s.removeDraftMicroStep,
      startW2DraftSplit: s.startW2DraftSplit,
      updateActionDraftSummary: s.updateActionDraftSummary,
      commitActionCard: s.commitActionCard,
      cancelActiveDraft: s.cancelActiveDraft,
    })),
  );

  if (!actionDraft) {
    return null;
  }

  const primaryStageTitle =
    actionDraft.mode === 'long_term_goal'
      ? w1Session.skeletonDraft?.stages.find(
          (stage) => stage.temp_id === actionDraft.target_stage_id,
        )?.title ?? '当前主攻阶段'
      : '日常零散';

  const summaryStats = getBackgroundSummaryStats(actionDraft.initial_background_summary);

  return (
    <section
      aria-label="当前行动确认卡"
      className={`${CALM_SURFACE_CLASSES.card} space-y-5 p-5 sm:p-7`}
    >
      <div className="space-y-1 border-b border-[#E7E5E0] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={CALM_SURFACE_CLASSES.sageBadge}>
            {actionDraft.mode === 'long_term_goal'
              ? `主攻阶段 · ${primaryStageTitle}`
              : '归入：日常零散'}
          </span>
          <span className="text-xs text-slate-500">
            所有任务与步骤都可随时修改，确认后才会写入本机记录
          </span>
        </div>
        <h2 className="text-lg font-medium text-slate-800">当前行动确认卡</h2>
      </div>

      {draftValidationError && (
        <div role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} px-4 py-3 text-sm`}>
          {draftValidationError}
        </div>
      )}

      {/* 任务与最小步骤列表 */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">
            行动任务（共 {actionDraft.tasks.length} 项）
          </span>
          {actionDraft.mode === 'long_term_goal' && (
            <button
              type="button"
              disabled={isCommittingDraft || actionDraft.tasks.length >= ACTION_MAX_TASKS}
              onClick={() => addActionTask()}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-3 py-1.5 text-xs`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>新增任务</span>
            </button>
          )}
        </div>

        {actionDraft.tasks.map((task, taskIdx) => {
          const hasSteps = task.micro_steps.length > 0;
          return (
            <div
              key={task.temp_id}
              className={`rounded-2xl border p-4 ${
                task.is_primary
                  ? 'border-[#4F7A65]/40 bg-[#EBF3EE]/35'
                  : 'border-[#E7E5E0] bg-[#FAF9F6]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-500">任务 {taskIdx + 1}</span>
                  {task.is_primary ? (
                    <span className={CALM_SURFACE_CLASSES.sageBadge}>首选启动任务</span>
                  ) : !hasSteps ? (
                    <span className={CALM_SURFACE_CLASSES.neutralBadge}>待拆解</span>
                  ) : null}
                </div>

                <button
                  type="button"
                  aria-label={`删除任务 ${taskIdx + 1}`}
                  disabled={isCommittingDraft}
                  onClick={() => {
                    removeActionTask(task.temp_id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-500 hover:bg-[#F5F3EE]"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>删除任务</span>
                </button>
              </div>

              <div className="mt-2.5">
                <label
                  htmlFor={`action-task-title-${task.temp_id}`}
                  className="mb-1 block text-xs text-slate-500"
                >
                  任务名称
                </label>
                <input
                  id={`action-task-title-${task.temp_id}`}
                  type="text"
                  value={task.title}
                  onChange={(e) => updateActionTaskTitle(task.temp_id, e.target.value)}
                  disabled={isCommittingDraft}
                  className={CALM_SURFACE_CLASSES.input}
                />
              </div>

              {/* 最小步骤区 */}
              <div className="mt-3 space-y-2.5">
                {hasSteps ? (
                  task.micro_steps.map((step, stepIdx) => {
                    const verbHint = actionDraftVerbHints.find(
                      (h) => h.taskTempId === task.temp_id && h.stepIndex === stepIdx,
                    );
                    return (
                      <div
                        key={`${task.temp_id}-step-${stepIdx}`}
                        className="rounded-xl border border-[#E7E5E0] bg-white p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-slate-400">第 {stepIdx + 1} 步</span>
                          <input
                            type="text"
                            aria-label={`任务 ${taskIdx + 1} 步骤 ${stepIdx + 1} 标题`}
                            value={step.title}
                            onChange={(e) =>
                              updateDraftMicroStep(task.temp_id, stepIdx, {
                                title: e.target.value,
                              })
                            }
                            disabled={isCommittingDraft}
                            placeholder="例如：打开文档写下 3 行提纲"
                            className={`${CALM_SURFACE_CLASSES.input} min-w-[200px] flex-1`}
                          />

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              max={180}
                              aria-label={`任务 ${taskIdx + 1} 步骤 ${stepIdx + 1} 预计分钟`}
                              value={step.est_minutes}
                              onChange={(e) => {
                                const parsed = Number.parseInt(e.target.value, 10);
                                updateDraftMicroStep(task.temp_id, stepIdx, {
                                  est_minutes: Number.isFinite(parsed) && parsed >= 1 ? parsed : 1,
                                });
                              }}
                              disabled={isCommittingDraft}
                              className="w-16 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-2 text-center text-sm text-slate-800 focus:border-[#4F7A65] focus:outline-none"
                            />
                            <span className="text-xs text-slate-500">分钟</span>
                          </div>

                          <button
                            type="button"
                            aria-label={`再拆细任务 ${taskIdx + 1} 步骤 ${stepIdx + 1}`}
                            disabled={isCommittingDraft}
                            onClick={() => void startW2DraftSplit(task.temp_id, stepIdx)}
                            className={`${CALM_SURFACE_CLASSES.secondaryButton} px-2.5 py-1.5 text-xs`}
                          >
                            再拆细
                          </button>

                          <button
                            type="button"
                            aria-label={`删除任务 ${taskIdx + 1} 步骤 ${stepIdx + 1}`}
                            disabled={isCommittingDraft}
                            onClick={() => {
                              removeDraftMicroStep(task.temp_id, stepIdx);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-slate-500 hover:bg-[#F5F3EE]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>删除步骤</span>
                          </button>
                        </div>

                        {verbHint && (
                          <div
                            className={`${CALM_SURFACE_CLASSES.gentleNotice} mt-2 flex items-start gap-2 px-3 py-2 text-xs`}
                          >
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {verbHint.message}（若习惯这样表达，保持现状也可直接保存）
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-slate-500">
                    该任务暂留为「待拆解」，等推进到它时再按需拆出小步骤即可。
                  </p>
                )}

                {task.is_primary && (
                  <div>
                    <button
                      type="button"
                      disabled={isCommittingDraft || task.micro_steps.length >= ACTION_MAX_MICRO_STEPS}
                      onClick={() => addDraftMicroStep(task.temp_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-[#F5F3EE]"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>新增步骤</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 初始「目标背景摘要」（<= 300 字） */}
      <div className="space-y-2 rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="action-background-summary"
            className="text-xs font-medium text-slate-700"
          >
            目标背景摘要
          </label>
          <span
            className={`text-xs tabular-nums ${
              summaryStats.isOverLimit ? 'font-medium text-[#92400E]' : 'text-slate-500'
            }`}
          >
            {summaryStats.length} / {summaryStats.maxLength} 字
          </span>
        </div>
        <textarea
          id="action-background-summary"
          rows={3}
          value={actionDraft.initial_background_summary}
          onChange={(e) => updateActionDraftSummary(e.target.value)}
          disabled={isCommittingDraft}
          placeholder="记录这段推进的背景、限制或希望自己记住的一句话（300 字以内）"
          className={CALM_SURFACE_CLASSES.input}
        />
        {summaryStats.isOverLimit && (
          <p className="text-xs text-[#92400E]">
            当前超出 {summaryStats.length - summaryStats.maxLength} 字，请精简到 300 字以内再保存。
          </p>
        )}
      </div>

      {/* 确认与取消（isCommittingDraft 时同时禁用确认与取消） */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5E0] pt-4">
        <button
          type="button"
          disabled={isCommittingDraft}
          onClick={cancelActiveDraft}
          className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2.5 text-sm`}
        >
          取消
        </button>

        <button
          type="button"
          disabled={isCommittingDraft}
          onClick={() => {
            void commitActionCard();
          }}
          className={`${CALM_SURFACE_CLASSES.primaryButton} px-5 py-2.5 text-sm font-medium`}
        >
          {isCommittingDraft ? '正在保存…' : '确认保存计划'}
        </button>
      </div>
    </section>
  );
}
