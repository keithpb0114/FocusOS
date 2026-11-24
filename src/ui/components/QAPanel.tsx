import { ArrowLeft, Loader2, RefreshCw, Send, Settings, Sparkles, XCircle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { W1TargetMode } from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES, W1_MODE_META } from '../theme/tokens';

export interface QAPanelProps {
  onOpenSettings: () => void;
}

export function QAPanel({ onOpenSettings }: QAPanelProps) {
  const {
    w1Session,
    w1InputDraft,
    w1Loading,
    w1Error,
    pendingW1Action,
    setActiveView,
    resetW1Session,
    setW1InputDraft,
    submitW1Input,
    escapeToDraft,
    selectDumpItem,
    switchDumpTargetMode,
    switchW1Mode,
    proceedAfterDumpPick,
    cancelActiveRequest,
    retryPendingW1Action,
    openDisclosureModal,
  } = useAppStore(
    useShallow((s) => ({
      w1Session: s.w1Session,
      w1InputDraft: s.w1InputDraft,
      w1Loading: s.w1Loading,
      w1Error: s.w1Error,
      pendingW1Action: s.pendingW1Action,
      setActiveView: s.setActiveView,
      resetW1Session: s.resetW1Session,
      setW1InputDraft: s.setW1InputDraft,
      submitW1Input: s.submitW1Input,
      escapeToDraft: s.escapeToDraft,
      selectDumpItem: s.selectDumpItem,
      switchDumpTargetMode: s.switchDumpTargetMode,
      switchW1Mode: s.switchW1Mode,
      proceedAfterDumpPick: s.proceedAfterDumpPick,
      cancelActiveRequest: s.cancelActiveRequest,
      retryPendingW1Action: s.retryPendingW1Action,
      openDisclosureModal: s.openDisclosureModal,
    })),
  );

  const activeMode = w1Session.mode ?? 'single_task';
  const modeMeta = W1_MODE_META[activeMode];
  const isPickOneStage = w1Session.stage === 'pick_one' && w1Session.pickedItem === null;
  const isPostPickReady =
    w1Session.pickedItem !== null &&
    w1Session.currentQuestion === null &&
    (w1Session.stage === 'goal_stage_qa' || w1Session.stage === 'task_quick_qa');
  const otherMode = w1Session.stage === 'goal_stage_qa' ? 'single_task'
    : w1Session.stage === 'task_quick_qa' ? 'long_term_goal' : null;
  const isSwitchSuggested = otherMode !== null &&
    w1Session.currentQuestion?.suggested_mode_switch === otherMode;

  const dumpChoices =
    w1Session.dumpItems.length > 0
      ? w1Session.dumpItems
      : w1Session.currentQuestion?.quick_options ?? [];

  const needsKeyHint =
    w1Error?.code === 'API_KEY_MISSING' ||
    w1Error?.status === 401 ||
    w1Error?.status === 403;

  const handleBackToList = () => {
    setActiveView('home');
  };

  const handleRestartMode = () => {
    resetW1Session();
    setActiveView('home');
  };

  const handleTargetModeChange = (target: W1TargetMode) => {
    switchDumpTargetMode(target);
  };

  const handleRetry = () => {
    if (!pendingW1Action) {
      return;
    }

    if (pendingW1Action.action.type === 'submit_user_turn') {
      if (w1InputDraft !== pendingW1Action.preservedDraft) {
        if (isPostPickReady) {
          void proceedAfterDumpPick(w1InputDraft);
        } else {
          // 无论输入为新文本还是已被用户清空，均按当前草稿提交而不回滚覆写
          void submitW1Input(w1InputDraft);
        }
        return;
      }
    } else if (
      pendingW1Action.action.type === 'escape_to_draft' &&
      w1InputDraft !== pendingW1Action.preservedDraft
    ) {
      void escapeToDraft(w1InputDraft);
      return;
    }

    void retryPendingW1Action();
  };

  return (
    <section
      aria-label="一问一答梳理区"
      className={`${CALM_SURFACE_CLASSES.card} space-y-5 p-5 sm:p-7`}
    >
      {/* 顶部模式条与返回 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E0] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className={CALM_SURFACE_CLASSES.sageBadge}>{modeMeta.title}</span>
          <span className="text-xs text-slate-500">
            第 {Math.max(1, w1Session.qaRound + (w1Session.currentQuestion ? 0 : 1))} 轮梳理
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleBackToList}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>返回清单</span>
          </button>
          <button
            type="button"
            onClick={handleRestartMode}
            className="rounded-lg px-2.5 py-1 text-xs text-slate-500 hover:bg-[#F5F3EE]"
          >
            换个入口
          </button>
        </div>
      </div>

      {otherMode && !isPostPickReady && (
        <div className={`flex flex-wrap items-center gap-2 text-xs ${
          isSwitchSuggested ? `${CALM_SURFACE_CLASSES.gentleNotice} p-3` : 'justify-end'
        }`}>
          {isSwitchSuggested && <p>这件事可以按「{W1_MODE_META[otherMode].title}」继续梳理。</p>}
          <button
            type="button"
            disabled={w1Loading}
            onClick={() => void switchW1Mode(otherMode)}
            className="rounded-lg px-2.5 py-1.5 text-[#355A48] underline underline-offset-2 hover:bg-[#EBF3EE] disabled:opacity-60"
          >
            切换到{W1_MODE_META[otherMode].title}
          </button>
        </div>
      )}

      {/* 温和错误提示（保留用户输入） */}
      {w1Error && (
        <div role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} p-4 text-sm`}>
          <p className="font-medium">{w1Error.userMessage}</p>
          <p className="mt-1 text-xs opacity-90">
            你刚才输入的内容都完整保留着，离线查看列表与正计时也随时可用。
          </p>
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
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E7E5E0] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-[#F5F3EE]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>重试</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 温和加载态（支持随时取消） */}
      {w1Loading && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] px-4 py-3.5 text-sm text-slate-600"
        >
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-[#4F7A65]" aria-hidden="true" />
            <span>正在帮你梳理头绪，可能需要几秒钟…</span>
          </div>
          <button
            type="button"
            onClick={cancelActiveRequest}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-[#F5F3EE]"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>取消</span>
          </button>
        </div>
      )}

      {/* 分支 A：brain_dump PickOne 选一件事卡片 */}
      {isPickOneStage && (
        <div className="space-y-4">
          {w1Session.currentEmpathyLine && (
            <p className="text-sm leading-relaxed text-slate-500">
              {w1Session.currentEmpathyLine}
            </p>
          )}
          <h3 className="text-lg font-medium leading-relaxed text-slate-800">
            {w1Session.currentQuestion?.text ?? '从刚才倒出的事里，先挑出今天最想卸下的一件吧：'}
          </h3>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {dumpChoices.map((item, index) => (
              <button
                key={`${index}-${item}`}
                type="button"
                disabled={w1Loading}
                onClick={() => selectDumpItem(item)}
                className="rounded-xl border border-[#E7E5E0] bg-[#FAF9F6] px-4 py-3 text-left text-sm font-medium text-slate-800 transition-colors hover:border-[#4F7A65]/50 hover:bg-[#EBF3EE]/60"
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 分支 B：PickOne 已选事，确认建议模式并继续梳理 */}
      {isPostPickReady && (
        <div className="space-y-4 rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4 sm:p-5">
          <div>
            <span className={CALM_SURFACE_CLASSES.sageBadge}>已挑出这一件事</span>
            <h3 className="mt-2 text-lg font-medium text-slate-800">{w1Session.pickedItem}</h3>
          </div>

          {w1Session.dumpItems.length > 1 && (
            <div className="space-y-1.5">
              <p className="text-xs text-slate-500">如果想换一件事先处理，也可以重新点选：</p>
              <div className="flex flex-wrap gap-2">
                {w1Session.dumpItems.map((item, index) => (
                  <button
                    key={`${index}-${item}`}
                    type="button"
                    disabled={w1Loading}
                    onClick={() =>
                      selectDumpItem(item, w1Session.suggestedTargetMode ?? undefined)
                    }
                    className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${
                      w1Session.pickedItem === item
                        ? 'bg-[#EBF3EE] font-medium text-[#355A48] ring-1 ring-[#4F7A65]/40'
                        : 'border border-[#E7E5E0] bg-white text-slate-600 hover:bg-[#F5F3EE]'
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs text-slate-500">建议归类方式（可一键切换）：</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={w1Session.suggestedTargetMode === 'single_task'}
                disabled={w1Loading}
                onClick={() => handleTargetModeChange('single_task')}
                className={`rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                  w1Session.suggestedTargetMode === 'single_task'
                    ? 'bg-[#4F7A65] text-white'
                    : 'border border-[#E7E5E0] bg-white text-slate-700 hover:bg-[#F5F3EE]'
                }`}
              >
                眼前一件事
              </button>
              <button
                type="button"
                aria-pressed={w1Session.suggestedTargetMode === 'long_term_goal'}
                disabled={w1Loading}
                onClick={() => handleTargetModeChange('long_term_goal')}
                className={`rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                  w1Session.suggestedTargetMode === 'long_term_goal'
                    ? 'bg-[#4F7A65] text-white'
                    : 'border border-[#E7E5E0] bg-white text-slate-700 hover:bg-[#F5F3EE]'
                }`}
              >
                长期大目标
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="w1-post-pick-input" className="block text-xs text-slate-500">
              补充一句背景或限制（可选）
            </label>
            <textarea
              id="w1-post-pick-input"
              rows={2}
              value={w1InputDraft}
              onChange={(e) => setW1InputDraft(e.target.value)}
              placeholder="例如：今天只有下班后 30 分钟空闲"
              className={CALM_SURFACE_CLASSES.input}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={w1Loading}
              onClick={() => {
                void escapeToDraft();
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-xs`}
            >
              不用问了，先出草案
            </button>

            <button
              type="button"
              disabled={w1Loading}
              onClick={() => {
                void proceedAfterDumpPick(w1InputDraft);
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium`}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>就先处理这件，继续梳理</span>
            </button>
          </div>
        </div>
      )}

      {/* 分支 C：常规单问 + 2-4 快捷选项 + 自由输入 */}
      {!isPostPickReady && (
        <div className="space-y-4">
          {!isPickOneStage && (
            <div className="space-y-3">
              {w1Session.currentEmpathyLine && (
                <p className="text-sm leading-relaxed text-slate-500">
                  {w1Session.currentEmpathyLine}
                </p>
              )}

              {w1Session.currentQuestion ? (
                <div className="space-y-3">
                  <h3 className="text-lg font-medium leading-relaxed text-slate-800">
                    {w1Session.currentQuestion.text}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {w1Session.currentQuestion.quick_options.map((option, index) => (
                      <button
                        key={`${index}-${option}`}
                        type="button"
                        disabled={w1Loading}
                        onClick={() => {
                          void submitW1Input(option);
                        }}
                        className="rounded-xl border border-[#E7E5E0] bg-[#FAF9F6] px-3.5 py-2 text-sm text-slate-700 transition-colors hover:border-[#4F7A65]/50 hover:bg-[#EBF3EE]/60 disabled:opacity-60"
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-base leading-relaxed text-slate-700">{modeMeta.openingPrompt}</p>
              )}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <label htmlFor="w1-free-input" className="block text-xs text-slate-500">
              {w1Session.currentQuestion ? '或者用自己的话回答' : '写下此刻的想法'}
            </label>
            <textarea
              id="w1-free-input"
              rows={3}
              value={w1InputDraft}
              onChange={(e) => setW1InputDraft(e.target.value)}
              placeholder={modeMeta.inputPlaceholder}
              className={CALM_SURFACE_CLASSES.input}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {/* 全程常驻逃生按钮（第 1 轮即可点击，不受 allow_skip_to_draft 限制） */}
            <button
              type="button"
              disabled={w1Loading}
              onClick={() => {
                void escapeToDraft();
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} px-4 py-2 text-xs`}
            >
              不用问了，先出草案
            </button>

            <button
              type="button"
              disabled={w1Loading}
              onClick={() => {
                void submitW1Input();
              }}
              className={`${CALM_SURFACE_CLASSES.primaryButton} inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium`}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>发送</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
