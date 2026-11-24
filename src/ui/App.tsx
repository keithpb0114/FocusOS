import { useEffect, useState } from 'react';
import { CalendarDays, Clock, ListTodo, Settings, Sparkles } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { APP_VERSION } from '../domain';
import type { FocusStoreApi } from '../orchestrator';
import { AchievementBar } from './components/AchievementBar';
import { ActionCardView } from './components/ActionCardView';
import { DisclosureModal } from './components/DisclosureModal';
import { FocusTimerView } from './components/FocusTimerView';
import { GoalListView } from './components/GoalListView';
import { IcebreakerExitModal } from './components/IcebreakerExitModal';
import { ModeSelector } from './components/ModeSelector';
import { QAPanel } from './components/QAPanel';
import { SettingsModal } from './components/SettingsModal';
import { SkeletonCardView } from './components/SkeletonCardView';
import { TodayScheduleView } from './components/TodayScheduleView';
import { W2SplitModal } from './components/W2SplitModal';
import { FocusStoreProvider, useAppStore } from './store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from './theme/tokens';

export interface AppProps {
  store?: FocusStoreApi;
}

function AppShell() {
  const {
    activeView,
    hydrated,
    isHydrating,
    settings,
    w1Session,
    skeletonDraft,
    actionDraft,
    activeTimer,
    isDisclosureModalOpen,
    hydrate,
    setActiveView,
  } = useAppStore(
    useShallow((s) => ({
      activeView: s.activeView,
      hydrated: s.hydrated,
      isHydrating: s.isHydrating,
      settings: s.settings,
      w1Session: s.w1Session,
      skeletonDraft: s.skeletonDraft,
      actionDraft: s.actionDraft,
      activeTimer: s.activeTimer,
      isDisclosureModalOpen: s.isDisclosureModalOpen,
      hydrate: s.hydrate,
      setActiveView: s.setActiveView,
    })),
  );

  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isDisclosurePreviewOpen, setIsDisclosurePreviewOpen] = useState(false);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const settingsVisible = isSettingsModalOpen || activeView === 'settings';

  const handleOpenSettings = () => {
    setIsSettingsModalOpen(true);
  };

  const handleCloseSettings = () => {
    setIsSettingsModalOpen(false);
    if (activeView === 'settings') {
      setActiveView('home');
    }
  };

  const isW1InProgress =
    w1Session.mode !== null || skeletonDraft !== null || actionDraft !== null;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-slate-800">
      {/* 顶部低噪导航栏 */}
      <header className="border-b border-[#E7E5E0] bg-white/80 backdrop-blur-xs">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EBF3EE] text-[#4F7A65]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-base font-medium tracking-tight text-slate-800">FocusOS</h1>
                <span
                  aria-label="当前版本"
                  className="rounded-md bg-[#EBF3EE] px-1.5 py-0.5 text-[10px] font-medium text-[#355A48]"
                >
                  {APP_VERSION}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">温和梳理 · 迈出第一步</p>
            </div>
          </div>

          <nav aria-label="主导航" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveView('home')}
              aria-current={activeView === 'home' ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                activeView === 'home'
                  ? 'bg-[#EBF3EE] text-[#355A48]'
                  : 'text-slate-600 hover:bg-[#F5F3EE]'
              }`}
            >
              <ListTodo className="h-3.5 w-3.5" aria-hidden="true" />
              <span>梳理与清单</span>
            </button>

            {isW1InProgress && (
              <button
                type="button"
                onClick={() => setActiveView('w1')}
                aria-current={activeView === 'w1' ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeView === 'w1'
                    ? 'bg-[#EBF3EE] text-[#355A48]'
                    : 'text-slate-600 hover:bg-[#F5F3EE]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>继续梳理</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveView('schedule')}
              aria-current={activeView === 'schedule' ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                activeView === 'schedule'
                  ? 'bg-[#EBF3EE] text-[#355A48]'
                  : 'text-slate-600 hover:bg-[#F5F3EE]'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
              <span>今日时段</span>
            </button>

            {activeTimer && activeView !== 'timer' && (
              <button
                type="button"
                onClick={() => setActiveView('timer')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EBF3EE] px-3 py-1.5 text-xs font-medium text-[#355A48] hover:bg-[#dcebe2]"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>回到正计时</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleOpenSettings}
              className={`${CALM_SURFACE_CLASSES.secondaryButton} inline-flex items-center gap-1.5 px-3 py-1.5 text-xs`}
            >
              <Settings className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>设置</span>
              <span className="text-[11px] text-slate-400">
                {settings.api_key ? '已配置 Key' : '未配置 Key'}
              </span>
            </button>
          </nav>
        </div>
      </header>

      {/* 主内容区域 */}
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {isHydrating && !hydrated && (
          <div className="rounded-2xl border border-[#E7E5E0] bg-white px-4 py-3 text-xs text-slate-500">
            正在读取本机记录…
          </div>
        )}

        {activeView !== 'timer' && <AchievementBar />}

        {(activeView === 'home' || activeView === 'settings') && (
          <div className="space-y-6">
            <ModeSelector />
            <GoalListView />
          </div>
        )}

        {activeView === 'w1' && (
          <div>
            {skeletonDraft !== null ? (
              <SkeletonCardView onOpenSettings={handleOpenSettings} />
            ) : actionDraft !== null ? (
              <ActionCardView />
            ) : w1Session.mode === null ? (
              <ModeSelector />
            ) : (
              <QAPanel onOpenSettings={handleOpenSettings} />
            )}
          </div>
        )}

        {activeView === 'timer' && <FocusTimerView />}

        {activeView === 'schedule' && <TodayScheduleView />}
      </main>

      {/* 全局弹窗 */}
      <W2SplitModal
        suspended={settingsVisible || isDisclosurePreviewOpen || isDisclosureModalOpen}
        onOpenSettings={handleOpenSettings}
      />
      <SettingsModal
        isOpen={settingsVisible}
        onClose={handleCloseSettings}
        onOpenDisclosurePreview={() => setIsDisclosurePreviewOpen(true)}
      />
      <DisclosureModal
        previewOpen={isDisclosurePreviewOpen}
        onClosePreview={() => setIsDisclosurePreviewOpen(false)}
      />
      <IcebreakerExitModal />
    </div>
  );
}

export function App({ store }: AppProps = {}) {
  if (store) {
    return (
      <FocusStoreProvider store={store}>
        <AppShell />
      </FocusStoreProvider>
    );
  }

  return <AppShell />;
}

export default App;
