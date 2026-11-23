import { useState } from 'react';
import { Bookmark, CalendarClock, Play } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { SlotType } from '../../domain';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES, SLOT_LABELS } from '../theme/tokens';

const EXIT_SLOTS: readonly Exclude<SlotType, 'custom'>[] = ['morning', 'afternoon', 'evening'];

export function IcebreakerExitModal() {
  const { isIcebreakerModalOpen, chooseIcebreakerExit } = useAppStore(
    useShallow((s) => ({
      isIcebreakerModalOpen: s.isIcebreakerModalOpen,
      chooseIcebreakerExit: s.chooseIcebreakerExit,
    })),
  );

  const [selectedSlot, setSelectedSlot] = useState<SlotType>('morning');

  if (!isIcebreakerModalOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="icebreaker-modal-title"
        className="w-full max-w-md rounded-2xl border border-[#E7E5E0] bg-white p-6 shadow-sm"
      >
        <h2 id="icebreaker-modal-title" className="text-lg font-medium text-slate-800">
          计划已经稳稳存好了
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
          不用一口气做完，选一个此刻觉得最轻松的出口吧。
        </p>

        <div className="mt-5 space-y-3">
          {/* ① 立刻开始第一步 */}
          <button
            type="button"
            onClick={() => {
              void chooseIcebreakerExit('start_first_step');
            }}
            className={`${CALM_SURFACE_CLASSES.primaryButton} flex w-full items-center justify-center gap-2 px-4 py-3 text-sm font-medium`}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>立刻开始第一步</span>
          </button>

          {/* ② 放进今天的某个时段 */}
          <div className="rounded-2xl border border-[#E7E5E0] bg-[#FAF9F6] p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">选择时段：</span>
              {EXIT_SLOTS.map((slot) => {
                const active = selectedSlot === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedSlot(slot)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#EBF3EE] text-[#355A48] ring-1 ring-[#4F7A65]/40'
                        : 'bg-white text-slate-600 hover:bg-[#F5F3EE]'
                    }`}
                  >
                    {SLOT_LABELS[slot]}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                void chooseIcebreakerExit('go_today_schedule', selectedSlot);
              }}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} mt-2.5 flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm`}
            >
              <CalendarClock className="h-4 w-4 text-[#4F7A65]" aria-hidden="true" />
              <span>放进今天的某个时段</span>
            </button>
          </div>

          {/* ③ 先存着，稍后再说 */}
          <button
            type="button"
            onClick={() => {
              void chooseIcebreakerExit('save_for_later');
            }}
            className={`${CALM_SURFACE_CLASSES.secondaryButton} flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm text-slate-600`}
          >
            <Bookmark className="h-4 w-4" aria-hidden="true" />
            <span>先存着，稍后再说</span>
          </button>
        </div>
      </div>
    </div>
  );
}
