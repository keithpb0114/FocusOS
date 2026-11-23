import { Compass, Sparkles, Wind } from 'lucide-react';
import type { W1Mode } from '../../domain';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES, W1_MODE_META } from '../theme/tokens';

const MODE_ORDER: readonly W1Mode[] = ['long_term_goal', 'single_task', 'brain_dump'];

const MODE_ICONS = {
  long_term_goal: Compass,
  single_task: Sparkles,
  brain_dump: Wind,
} as const;

export function ModeSelector() {
  const startW1Mode = useAppStore((s) => s.startW1Mode);

  return (
    <section aria-label="选择梳理模式" className={`${CALM_SURFACE_CLASSES.card} p-5 sm:p-6`}>
      <div className="space-y-1">
        <h2 className="text-base font-medium text-slate-800">今天想从哪里开始梳理？</h2>
        <p className="text-xs text-slate-500">
          不用一次想全，选一个最贴近现在状态的入口，我们一步步来。
        </p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {MODE_ORDER.map((mode) => {
          const meta = W1_MODE_META[mode];
          const Icon = MODE_ICONS[mode];
          return (
            <button
              key={mode}
              type="button"
              onClick={() => startW1Mode(mode)}
              className="group flex flex-col items-start rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-4 text-left transition-colors hover:border-[#4F7A65]/50 hover:bg-[#EBF3EE]/50"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EBF3EE] text-[#4F7A65]">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <span className="mt-3 text-sm font-medium text-slate-800 group-hover:text-[#355A48]">
                {meta.title}
              </span>
              <span className="mt-1 text-xs leading-relaxed text-slate-500">{meta.subtitle}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
