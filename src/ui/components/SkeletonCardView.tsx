import { useState } from 'react';
import { Check, Loader2, Plus, RefreshCw, Settings, Trash2, XCircle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { SKELETON_MAX_STAGES } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

export interface SkeletonCardViewProps {
  onOpenSettings: () => void;
}

export function SkeletonCardView({ onOpenSettings }: SkeletonCardViewProps) {
  const {
    skeletonDraft,
    draftValidationError,
    w1Loading,
    w1Error,
    pendingW1Action,
    updateSkeletonGoalTitle,
    updateSkeletonStage,
    selectSkeletonPrimaryStage,
    addSkeletonStage,
    removeSkeletonStage,
    adjustSkeleton,
    confirmSkeleton,
    cancelActiveDraft,
    cancelActiveRequest,
    retryPendingW1Action,
    openDisclosureModal,
    switchW1Mode,
  } = useAppStore(
    useShallow((s) => ({
      skeletonDraft: s.skeletonDraft,
      draftValidationError: s.draftValidationError,
      w1Loading: s.w1Loading,
      w1Error: s.w1Error,
      pendingW1Action: s.pendingW1Action,
      updateSkeletonGoalTitle: s.updateSkeletonGoalTitle,
      updateSkeletonStage: s.updateSkeletonStage,
      selectSkeletonPrimaryStage: s.selectSkeletonPrimaryStage,
      addSkeletonStage: s.addSkeletonStage,
      removeSkeletonStage: s.removeSkeletonStage,
      adjustSkeleton: s.adjustSkeleton,
      confirmSkeleton: s.confirmSkeleton,
      cancelActiveDraft: s.cancelActiveDraft,
      cancelActiveRequest: s.cancelActiveRequest,
      retryPendingW1Action: s.retryPendingW1Action,
      openDisclosureModal: s.openDisclosureModal,
      switchW1Mode: s.switchW1Mode,
    })),
  );

  const [adjustFeedback, setAdjustFeedback] = useState('');

  if (!skeletonDraft) {
    return null;
  }

  const needsKeyHint =
    w1Error?.code === 'API_KEY_MISSING' ||
    w1Error?.status === 401 ||
    w1Error?.status === 403;

  return (
    <section
      aria-label="阶段骨架确认卡"
      className={`${CALM_SURFACE_CLASSES.card} space-y-5 p-5 sm:p-7`}
    >
      <div className="space-y-1 border-b border-[#E7E5E0] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={CALM_SURFACE_CLASSES.sageBadge}>第一步确认 · 阶段骨架</span>
          <span className="text-xs text-slate-500">
            先定大方向和当前主攻阶段，确认后再只拆这一个阶段的行动
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-slate-800">阶段骨架确认卡</h2>
          <button
            type="button"
            disabled={w1Loading}
            onClick={() => void switchW1Mode('single_task')}
            className="rounded-lg px-2.5 py-1.5 text-xs text-[#355A48] underline underline-offset-2 hover:bg-[#EBF3EE] disabled:opacity-60"
          >
            切换到眼前一件事
          </button>
        </div>
      </div>

      {draftValidationError && (
        <div role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} px-4 py-3 text-sm`}>
          {draftValidationError}
        </div>
      )}

      {w1Error && (
        <div role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} p-4 text-sm`}>
          <p className="font-medium">{w1Error.userMessage}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {needsKeyHint && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#92400E] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>去设置填写 Key</span>
              </button>
            )}
            {w1Error.code === 'DISCLOSURE_REQUIRED' && pendingW1Action && (
              <button
                type="button"
                onClick={openDisclosureModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F7A65] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#416755]"
              >
                <span>查看联网说明</span>
              </button>
            )}
            {w1Error.retryable && pendingW1Action && w1Error.code !== 'DISCLOSURE_REQUIRED' && (
              <button
                type="button"
                onClick={() => {
                  void retryPendingW1Action();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E5E0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F5F3EE]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>重试</span>
              </button>
            )}
          </div>
        </div>
      )}

      {w1Loading && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] px-4 py-3 text-sm text-slate-600"
        >
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F7A65]" aria-hidden="true" />
            <span>正在为你继续梳理…</span>
          </div>
          <button
            type="button"
            onClick={cancelActiveRequest}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-3 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>取消</span>
          </button>
        </div>
      )}

      {/* 目标标题行内编辑 */}
      <div className="space-y-1.5">
        <label htmlFor="skeleton-goal-title" className="block text-xs font-medium text-slate-600">
          长期目标名称
        </label>
        <input
          id="skeleton-goal-title"
          type="text"
          value={skeletonDraft.goal_title}
          onChange={(e) => updateSkeletonGoalTitle(e.target.value)}
          disabled={w1Loading}
          className={CALM_SURFACE_CLASSES.input}
        />
      </div>

      {/* 2–5 个阶段列表（严禁展开或预览下层任务与步骤） */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">
            阶段骨架（共 {skeletonDraft.stages.length} 个阶段，点选其一设为主攻阶段）
          </span>
          <button
            type="button"
            disabled={w1Loading || skeletonDraft.stages.length >= SKELETON_MAX_STAGES}
            onClick={() => addSkeletonStage()}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1 px-3 py-1.5 text-xs`}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>增加阶段</span>
          </button>
        </div>

        <div className="space-y-3">
          {skeletonDraft.stages.map((stage, idx) => {
            const isPrimary = skeletonDraft.selected_stage_temp_id === stage.temp_id;
            return (
              <div
                key={stage.temp_id}
                className={`rounded-2xl border p-4 transition-colors ${
                  isPrimary
                    ? 'border-[#4F7A65]/50 bg-[#EBF3EE]/45'
                    : 'border-[#E7E5E0] bg-[#FAF9F6]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">阶段 {idx + 1}</span>
                    {isPrimary && (
                      <span className={CALM_SURFACE_CLASSES.sageBadge}>当前主攻阶段</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={isPrimary}
                      disabled={w1Loading}
                      onClick={() => selectSkeletonPrimaryStage(stage.temp_id)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        isPrimary
                          ? 'bg-[#4F7A65] text-white'
                          : 'border border-[#E7E5E0] bg-white text-slate-700 hover:bg-[#F5F3EE]'
                      }`}
                    >
                      {isPrimary && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>{isPrimary ? '已设为主攻' : '设为主攻阶段'}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`删除阶段 ${idx + 1}`}
                      disabled={w1Loading}
                      onClick={() => {
                        removeSkeletonStage(stage.temp_id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-500 hover:bg-[#F5F3EE]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>删除阶段</span>
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`stage-title-${stage.temp_id}`}
                      className="mb-1 block text-xs text-slate-500"
                    >
                      阶段标题
                    </label>
                    <input
                      id={`stage-title-${stage.temp_id}`}
                      type="text"
                      value={stage.title}
                      onChange={(e) =>
                        updateSkeletonStage(stage.temp_id, { title: e.target.value })
                      }
                      disabled={w1Loading}
                      className={CALM_SURFACE_CLASSES.input}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`stage-signal-${stage.temp_id}`}
                      className="mb-1 block text-xs text-slate-500"
                    >
                      完成标志（1 句话）
                    </label>
                    <input
                      id={`stage-signal-${stage.temp_id}`}
                      type="text"
                      value={stage.done_signal}
                      onChange={(e) =>
                        updateSkeletonStage(stage.temp_id, { done_signal: e.target.value })
                      }
                      disabled={w1Loading}
                      className={CALM_SURFACE_CLASSES.input}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 重调方向 */}
      <div className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4">
        <label htmlFor="skeleton-adjust-input" className="block text-xs font-medium text-slate-600">
          觉得阶段方向不太贴合？（可选输入调整建议，或留空直接回去再聊）
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            id="skeleton-adjust-input"
            type="text"
            value={adjustFeedback}
            onChange={(e) => setAdjustFeedback(e.target.value)}
            placeholder="例如：把前两个阶段合并，或先聚焦基础练习"
            disabled={w1Loading}
            className={`${CALM_SURFACE_CLASSES.input} flex-1`}
          />
          <button
            type="button"
            disabled={w1Loading}
            onClick={() => {
              void adjustSkeleton(adjustFeedback);
            }}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} shrink-0 px-4 py-2 text-xs font-medium`}
          >
            重调方向
          </button>
        </div>
      </div>

      {/* 底部确认与取消（绝不静默写入） */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5E0] pt-4">
        <button
          type="button"
          disabled={w1Loading}
          onClick={cancelActiveDraft}
          className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2.5 text-sm`}
        >
          取消
        </button>

        <button
          type="button"
          disabled={w1Loading}
          onClick={() => {
            void confirmSkeleton();
          }}
          className={`${CALM_SURFACE_CLASSES.primaryButton} px-5 py-2.5 text-sm font-medium`}
        >
          {w1Loading ? '正在拆解行动…' : '确认阶段骨架，继续拆行动'}
        </button>
      </div>
    </section>
  );
}
