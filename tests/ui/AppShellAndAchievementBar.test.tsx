import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../../src/domain';
import { App } from '../../src/ui/App';
import {
  createSeededTestStore,
  makeActionPayload,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('AppShell & AchievementBar', () => {
  it('UI-APP-01 & UI-APP-02: hydrates automatically on mount and switches primary views', async () => {
    const { store, storage } = await createSeededTestStore({
      apiKey: 'sk-app-shell',
      disclosureAccepted: true,
    });
    // 重置 hydrated 为 false 验证 App 挂载触发 hydrate()
    store.setState({ hydrated: false });
    await storage.saveSetting('api_key', 'sk-app-shell');

    render(<App store={store} />);

    await waitFor(() => {
      expect(store.getState().hydrated).toBe(true);
    });
    expect(screen.getByText('FocusOS')).toBeInTheDocument();
    expect(screen.getByLabelText('当前版本')).toHaveTextContent(APP_VERSION);
    expect(screen.getByText('已配置 Key')).toBeInTheDocument();

    // 切换今日时段视图
    fireEvent.click(screen.getByRole('button', { name: '今日时段' }));
    expect(store.getState().activeView).toBe('schedule');
    expect(screen.getByRole('heading', { name: /今日时段/ })).toBeInTheDocument();

    // 打开设置弹窗
    fireEvent.click(screen.getByRole('button', { name: /设置/ }));
    expect(screen.getByRole('dialog', { name: '本机设置' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭设置' }));
    expect(screen.queryByRole('dialog', { name: '本机设置' })).not.toBeInTheDocument();

    // 切回梳理与清单
    fireEvent.click(screen.getByRole('button', { name: '梳理与清单' }));
    expect(store.getState().activeView).toBe('home');
  });

  it('UI-ACH-01 ~ UI-ACH-03: renders step count & minutes, toggles details, and undoes completion accurately', async () => {
    const { store, advanceTime } = await createSeededTestStore({
      apiKey: 'sk-ach',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '成就测试'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('写周报');
    const commitRes = await store.getState().commitActionCard();
    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    const steps = store.getState().goalTree.looseTasks[0].microSteps;
    const step1 = steps[0];
    const step2 = steps[1];

    // 第一步耗时 95 秒完成，第二步耗时 40 秒完成 -> 合计 135 秒 = 2 分钟，2 步
    await store.getState().startStepTimer(step1.id);
    advanceTime(95_000);
    await store.getState().completeStep(step1.id);

    await store.getState().startStepTimer(step2.id);
    advanceTime(40_000);
    await store.getState().completeStep(step2.id);
    store.getState().setActiveView('home');

    render(<App store={store} />);
    await waitFor(() => {
      expect(store.getState().hydrated).toBe(true);
    });

    const achievementBar = screen.getByLabelText('今日成就');
    expect(within(achievementBar).getByText('今日成就')).toBeInTheDocument();
    expect(within(achievementBar).getByText('2 步')).toBeInTheDocument();
    expect(within(achievementBar).getByText('2 分钟')).toBeInTheDocument();

    // 展开明细
    fireEvent.click(within(achievementBar).getByRole('button', { name: '展开明细' }));
    expect(within(achievementBar).getByText(step1.title)).toBeInTheDocument();
    expect(within(achievementBar).getByText(step2.title)).toBeInTheDocument();

    // 点击撤销完成第一条
    const undoButtons = within(achievementBar).getAllByRole('button', { name: '撤销完成' });
    fireEvent.click(undoButtons[0]);

    await waitFor(() => {
      expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    });
    // 剩余第二步 40 秒 -> 0 分钟
    expect(within(achievementBar).getByText('1 步')).toBeInTheDocument();
    expect(within(achievementBar).getByText('0 分钟')).toBeInTheDocument();

    const updatedStep1 = store.getState().goalTree.looseTasks[0].microSteps[0];
    expect(updatedStep1.status).toBe('paused');
    expect(updatedStep1.elapsed_seconds).toBe(95);

    // 收起明细
    fireEvent.click(within(achievementBar).getByRole('button', { name: '收起明细' }));
    expect(within(achievementBar).queryByRole('button', { name: '撤销完成' })).not.toBeInTheDocument();
  });
});
