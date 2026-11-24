import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Clock, RotateCcw, Sparkles } from 'lucide-react';
import { formatElapsedClock } from '../../domain';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

export function AchievementBar() {
  const todayAchievement = useAppStore((s) => s.todayAchievement);
  const undoStepCompletion = useAppStore((s) => s.undoStepCompletion);
  const [expanded, setExpanded] = useState(false);

  const { completedStepCount, totalMinutes, completedSteps, carriedSteps } = todayAchievement;

  return (
    <section
      aria-label="今日成就"
      className={`${CALM_SURFACE_CLASSES.card} px-5 py-4 transition-colors`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-[#355A48]">
            <Sparkles className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
            <span className="text-sm font-medium">今日成就</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <span className={CALM_SURFACE_CLASSES.sageBadge}>{completedStepCount} 步</span>
            <span className={CALM_SURFACE_CLASSES.sageBadge}>{totalMinutes} 分钟</span>
            {completedStepCount === 0 ? (
              <span className="text-xs text-slate-500">随时从最小的一步开始</span>
            ) : (
              <span className="text-xs text-slate-500">每划掉一小步，都在真实向前推进</span>
            )}
          </div>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E5E0] bg-[#FAF9F6] px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-[#F5F3EE]"
        >
          <span>{expanded ? '收起明细' : '展开明细'}</span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {expanded && (
        <div className="mt-4 border-t border-[#E7E5E0] pt-3">
          {completedSteps.length === 0 && carriedSteps.length === 0 ? (
            <p className="text-xs text-slate-500">
              今天还没有划掉的步骤，挑一件最轻的小事试试看。
            </p>
          ) : (
            <ul className="space-y-2">
              {completedSteps.map((item) => (
                <li
                  key={item.stepId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#4F7A65]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800">{item.stepTitle}</p>
                      <p className="text-xs text-slate-500">
                        {item.goalTitle ?? '日常零散'} · {item.taskTitle} · 今日投入{' '}
                        {formatElapsedClock(item.todaySeconds)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      void undoStepCompletion(item.stepId);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E7E5E0] bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-[#F5F3EE]"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>撤销完成</span>
                  </button>
                </li>
              ))}
              {carriedSteps.map((item) => (
                <li key={item.stepId} className="flex items-start gap-2.5 rounded-xl bg-[#FAF9F6] px-3.5 py-2.5 text-sm">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#4F7A65]" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800">{item.stepTitle}</p>
                    <p className="text-xs text-slate-500">
                      {item.taskTitle} · 拆细前今日投入 {formatElapsedClock(item.todaySeconds)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
