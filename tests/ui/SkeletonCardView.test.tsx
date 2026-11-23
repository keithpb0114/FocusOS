import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SkeletonCardView } from '../../src/ui/components/SkeletonCardView';
import {
  createSeededTestStore,
  makeActionPayload,
  makeSkeletonPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('SkeletonCardView', () => {
  it('UI-SKEL-01 & UI-SKEL-02: renders only goal & stages without tasks/steps, supports inline edits, primary switch, and empty-guard', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-skel',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeSkeletonPayload('学会独立剪辑视频'))],
    });

    store.getState().startW1Mode('long_term_goal');
    await store.getState().escapeToDraft('想学视频剪辑');

    renderWithStore(<SkeletonCardView onOpenSettings={vi.fn()} />, store);

    // 绝不渲染下层任务/步骤/背景摘要编辑框
    expect(screen.getByDisplayValue('学会独立剪辑视频')).toBeInTheDocument();
    expect(screen.queryByText(/当前行动确认卡/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/目标背景摘要/)).not.toBeInTheDocument();
    expect(screen.queryByText(/最小步骤/)).not.toBeInTheDocument();

    // 修改目标标题与第一阶段内容
    fireEvent.change(screen.getByLabelText('长期目标名称'), {
      target: { value: '独立完成 3 支短片' },
    });
    expect(store.getState().skeletonDraft?.goal_title).toBe('独立完成 3 支短片');

    // 切换第 2 阶段为主攻阶段
    const switchBtns = screen.getAllByRole('button', { name: '设为主攻阶段' });
    fireEvent.click(switchBtns[0]);
    expect(store.getState().skeletonDraft?.selected_stage_temp_id).toBe('s2');

    // 增加阶段 -> 共 3 个阶段
    fireEvent.click(screen.getByRole('button', { name: '增加阶段' }));
    expect(store.getState().skeletonDraft?.stages).toHaveLength(3);

    // 删减至仅剩 1 个阶段时再次删除必须温和拦截不删空
    fireEvent.click(screen.getByRole('button', { name: '删除阶段 3' }));
    fireEvent.click(screen.getByRole('button', { name: '删除阶段 2' }));
    expect(store.getState().skeletonDraft?.stages).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: '删除阶段 1' }));
    expect(store.getState().skeletonDraft?.stages).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toContain('至少需要保留 1 个阶段');
  });

  it('UI-SKEL-03 & UI-SKEL-04: adjusts direction, confirms to action card, and writes zero records on cancel', async () => {
    const { store, storage, callCount } = await createSeededTestStore({
      apiKey: 'sk-skel-flow',
      disclosureAccepted: true,
      handlers: [
        () => wrapDeepSeekFrame(makeSkeletonPayload('原始目标')),
        () => wrapDeepSeekFrame(makeSkeletonPayload('调整后的目标')),
        () => wrapDeepSeekFrame(makeActionPayload('s2', '骨架确认后拆出行动')),
      ],
    });

    store.getState().startW1Mode('long_term_goal');
    await store.getState().escapeToDraft('学钢琴');

    const { unmount } = renderWithStore(<SkeletonCardView onOpenSettings={vi.fn()} />, store);

    // 1. 重调方向
    fireEvent.change(screen.getByLabelText(/觉得阶段方向不太贴合/), {
      target: { value: '希望先从练习曲入手' },
    });
    fireEvent.click(screen.getByRole('button', { name: '重调方向' }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('调整后的目标')).toBeInTheDocument();
    });
    expect(callCount()).toBe(2);

    // 2. 取消零落库
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(store.getState().skeletonDraft).toBeNull();
    expect((await storage.getGoalTree()).goals).toHaveLength(0);
    unmount();

    // 重新生成骨架后点确认推进到 action_card
    const { store: store2 } = await createSeededTestStore({
      apiKey: 'sk-skel-confirm',
      disclosureAccepted: true,
      handlers: [
        () => wrapDeepSeekFrame(makeSkeletonPayload('第二轮目标')),
        () => wrapDeepSeekFrame(makeActionPayload('s1', '确认后行动')),
      ],
    });
    store2.getState().startW1Mode('long_term_goal');
    await store2.getState().escapeToDraft('做网站');
    renderWithStore(<SkeletonCardView onOpenSettings={vi.fn()} />, store2);

    fireEvent.click(screen.getByRole('button', { name: '确认阶段骨架，继续拆行动' }));
    await waitFor(() => {
      expect(store2.getState().actionDraft).not.toBeNull();
    });
  });

  it('UI-SKEL-05: shows 查看联网说明 button instead of 重试 when DISCLOSURE_REQUIRED occurs during adjustSkeleton', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-skel-disc',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeSkeletonPayload('披露测试目标'))],
    });

    store.getState().startW1Mode('long_term_goal');
    await store.getState().escapeToDraft('学摄影');
    await store.getState().resetDisclosure();

    renderWithStore(<SkeletonCardView onOpenSettings={vi.fn()} />, store);

    fireEvent.change(screen.getByLabelText(/觉得阶段方向不太贴合/), {
      target: { value: '调整一下阶段' },
    });
    fireEvent.click(screen.getByRole('button', { name: '重调方向' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '查看联网说明' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  });
});
