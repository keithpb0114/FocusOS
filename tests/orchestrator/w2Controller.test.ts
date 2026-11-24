import { describe, expect, it, vi } from 'vitest';
import { BrowserStorageAdapter, type HttpAdapter } from '../../src/adapters';
import { createFocusStore } from '../../src/orchestrator';

const firstStepTitle = '打开评论草稿并写下一条提纲';
const action = {
  frame_type: 'action_card',
  action_card: {
    target_stage_id: null,
    initial_background_summary: '先准备文章评论草稿。',
    tasks: [{
      temp_id: 't1', title: '起草文章评论', is_primary: true,
      micro_steps: [
        { title: firstStepTitle, est_minutes: 8 },
        { title: '保存评论草稿到本机', est_minutes: 5 },
      ],
    }],
  },
};

function split(sourceId: string, withPatch = false) {
  return {
    frame_type: 'split_card',
    split_card: {
      source_step_id: sourceId,
      replacement_steps: [
        { title: '打开记事本并写下文章标题', est_minutes: 2 },
        { title: '复制原文中一小段到草稿', est_minutes: 4 },
      ],
    },
    ...(withPatch ? {
      background_patch: {
        has_update: true, change_note: '先保存草稿等模板', merged_summary: '评论先在本机起草，明天模板到了再调整。',
      },
    } : {}),
  };
}

function complete(frame: unknown) {
  return { choices: [{ message: { content: JSON.stringify(frame) } }] };
}

async function readyStore() {
  const storage = new BrowserStorageAdapter();
  await storage.saveSetting('api_key', 'sk-w2-test');
  await storage.saveSetting('disclosure_accepted', 'true');
  const post = vi.fn<(url: string, body: unknown) => Promise<unknown>>();
  const http: HttpAdapter = {
    async postJson<TReq, TRes>(url: string, body: TReq): Promise<TRes> {
      return await post(url, body) as TRes;
    },
  };
  let time = new Date(2026, 10, 23, 10, 0).getTime();
  const store = createFocusStore({ storage, http, now: () => new Date(time) });
  await store.getState().hydrate();
  return { storage, post, store, advance: (seconds: number) => { time += seconds * 1000; } };
}

describe('W2 Store integration', () => {
  it('replaces only the W1 draft in memory, retains the blocker lineage through editing and saves it on W1 confirmation', async () => {
    const { storage, post, store } = await readyStore();
    post.mockResolvedValueOnce(complete(action)).mockResolvedValueOnce(complete(split('t1:0')));
    store.getState().startW1Mode('single_task');
    expect((await store.getState().submitW1Input('给我读过的文章写一段评论')).ok).toBe(true);
    await store.getState().startW2DraftSplit('t1', 0);
    expect(post).toHaveBeenCalledTimes(2);
    const first = store.getState().w2Session;
    expect(first?.stage).toBe('split_confirm_card');
    if (first?.stage !== 'split_confirm_card') throw new Error('Expected split confirmation');
    expect(await store.getState().confirmW2(first.card, true)).toBe(true);
    expect((await storage.getGoalTree()).looseTasks).toHaveLength(0);
    expect(store.getState().actionDraft?.tasks[0].micro_steps.map((step) => step.stuck_count)).toEqual([1, 1, undefined]);

    store.getState().updateDraftMicroStep('t1', 0, { title: '打开空白纸写下文章标题' });
    await store.getState().startW2DraftSplit('t1', 0);
    expect(store.getState().w2Session?.stage).toBe('diagnosing_blocker');
    expect(post).toHaveBeenCalledTimes(2);
    post.mockResolvedValueOnce(complete(split('t1:0', true)));
    await store.getState().answerW2Blocker('missing_material', '明天才能拿到模板');
    const second = store.getState().w2Session;
    expect(second?.stage).toBe('split_confirm_card');
    if (second?.stage !== 'split_confirm_card') throw new Error('Expected split confirmation');
    expect(await store.getState().confirmW2(second.card, true)).toBe(true);
    expect(store.getState().actionDraft?.initial_background_summary).toContain('明天模板');
    expect((await storage.getGoalTree()).looseTasks).toHaveLength(0);
    expect((await store.getState().commitActionCard()).ok).toBe(true);
    const [saved] = (await storage.getGoalTree()).looseTasks;
    expect(saved.microSteps.map((step) => step.stuck_count)).toEqual([2, 2, 1, 0]);
    expect(saved.task.background_summary).toContain('明天模板');
  });

  it('blocks the W2 repair on disclosure reset in flight and only resumes after acceptance', async () => {
    const { post, storage, store } = await readyStore();
    post.mockResolvedValueOnce(complete(action));
    store.getState().startW1Mode('single_task');
    await store.getState().submitW1Input('起草文章评论');
    const plan = await store.getState().commitActionCard();
    if (!plan.ok) throw new Error('Expected a saved W1 plan');
    const id = plan.result.firstStepId;

    let finishFirst: (response: ReturnType<typeof complete>) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((resolve) => {
      finishFirst = resolve;
    }));
    const pending = store.getState().startW2Split(id);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    await storage.deleteSetting('disclosure_accepted');
    finishFirst(complete({ invalid: true }));
    await pending;
    expect(post).toHaveBeenCalledTimes(2);
    expect(store.getState().w2Error?.code).toBe('DISCLOSURE_REQUIRED');
    expect(store.getState().isDisclosureModalOpen).toBe(true);
    store.getState().dismissDisclosureModal();
    post.mockResolvedValueOnce(complete(split(id)));
    await store.getState().acceptDisclosure();
    expect(store.getState().w2Session?.stage).toBe('split_confirm_card');
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('does not replay captured W2 context after business data is cleared before consent', async () => {
    const { post, storage, store } = await readyStore();
    post.mockResolvedValueOnce(complete(action));
    store.getState().startW1Mode('single_task');
    await store.getState().submitW1Input('起草文章评论');
    const plan = await store.getState().commitActionCard();
    if (!plan.ok) throw new Error('Expected a saved W1 plan');

    await storage.deleteSetting('disclosure_accepted');
    await store.getState().startW2Split(plan.result.firstStepId);
    expect(store.getState().w2Error?.code).toBe('DISCLOSURE_REQUIRED');
    expect(post).toHaveBeenCalledTimes(1);

    await storage.clearBusinessData();
    await store.getState().acceptDisclosure();
    expect(post).toHaveBeenCalledTimes(1);
    expect(store.getState().w2Session).toBeNull();
    expect(store.getState().goalTree.looseTasks).toHaveLength(0);
    expect(store.getState().lastError).toMatch(/已同步/);
  });

  it('settles the running segment before generation and preserves the draft on a failed replacement write', async () => {
    const { post, storage, store, advance } = await readyStore();
    post.mockResolvedValueOnce(complete(action));
    store.getState().startW1Mode('single_task');
    await store.getState().submitW1Input('起草文章评论');
    const plan = await store.getState().commitActionCard();
    if (!plan.ok) throw new Error('Expected a saved W1 plan');
    const id = plan.result.firstStepId;
    await store.getState().chooseIcebreakerExit('start_first_step');
    advance(180);

    post.mockImplementationOnce(async (_url, body) => {
      expect(await storage.listStepSessions()).toMatchObject([{ micro_step_id: id, duration_seconds: 180 }]);
      expect(JSON.stringify(body)).not.toContain('elapsed_seconds');
      return complete(split(id));
    });
    await store.getState().startW2Split(id);
    const session = store.getState().w2Session;
    expect(session?.stage).toBe('split_confirm_card');
    if (session?.stage !== 'split_confirm_card') throw new Error('Expected split confirmation');
    vi.spyOn(storage, 'replaceMicroStepWithSplit').mockRejectedValueOnce(new Error('暂时无法写入'));
    expect(await store.getState().confirmW2(session.card, false)).toBe(false);
    expect(store.getState().w2Session).toBe(session);
    expect(store.getState().w2Error?.userMessage).toBe('暂时无法写入');
    expect(await storage.listStepSessions()).toMatchObject([{ micro_step_id: id, duration_seconds: 180 }]);

    const committed = store.getState().confirmW2(session.card, false);
    expect(await store.getState().confirmW2(session.card, false)).toBe(false);
    expect(await committed).toBe(true);
    expect(store.getState().w2Session).toBeNull();
    const active = store.getState().activeTimer;
    expect(active).toMatchObject({ status: 'paused', baseElapsedSeconds: 0 });
    expect(active?.stepId).not.toBe(id);
    expect(await storage.listStepSessions()).toMatchObject([{ micro_step_id: active?.stepId, duration_seconds: 180 }]);
  });
});
