import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HttpAdapterError } from '../../src/adapters';
import { App } from '../../src/ui/App';
import { ModeSelector } from '../../src/ui/components/ModeSelector';
import { QAPanel } from '../../src/ui/components/QAPanel';
import {
  createSeededTestStore,
  makeActionPayload,
  makeQuestionPayload,
  makeSkeletonPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('ModeSelector & QAPanel', () => {
  it('can reopen disclosure after clearing an unshared escape draft without sending it', async () => {
    const { store, callCount } = await createSeededTestStore({ apiKey: 'sk-qa' });
    store.getState().startW1Mode('single_task');
    render(<App store={store} />);

    const input = screen.getByLabelText('写下此刻的想法');
    fireEvent.change(input, { target: { value: '不再分享的事' } });
    fireEvent.click(screen.getByRole('button', { name: '不用问了，先出草案' }));
    fireEvent.click(await screen.findByRole('button', { name: '暂不使用' }));
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '查看联网说明' }));
    fireEvent.click(screen.getByRole('button', { name: '同意并继续' }));

    expect(await screen.findByText('可以先写一两句当下的想法，再开始梳理。')).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(callCount()).toBe(0);
  });

  it('UI-W1-01: renders all three explicit mode buttons and enters selected W1 mode', async () => {
    const { store } = await createSeededTestStore();
    renderWithStore(<ModeSelector />, store);

    expect(screen.getByRole('button', { name: /长期大目标/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /眼前一件事/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /脑子很乱先理头绪/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
    expect(store.getState().activeView).toBe('w1');
    expect(store.getState().w1Session.mode).toBe('brain_dump');
    expect(store.getState().w1Session.stage).toBe('dump_calm');
  });

  it('switches from single-task Q&A with a visible recommendation and keeps unfinished text', async () => {
    const frame = makeQuestionPayload('从哪部分开头更顺手？', ['先列目录', '先挑范例']);
    const { store, callCount } = await createSeededTestStore({
      apiKey: 'sk-mode-switch',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame({
        ...frame,
        question: { ...frame.question, suggested_mode_switch: 'long_term_goal' },
      })],
    });
    store.getState().startW1Mode('single_task');
    renderWithStore(<QAPanel onOpenSettings={vi.fn()} />, store);

    fireEvent.change(screen.getByLabelText('写下此刻的想法'), { target: { value: '做一份作品集' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByText('这件事可以按「长期大目标」继续梳理。');
    const conversation = store.getState().w1Session.messages;
    fireEvent.change(screen.getByLabelText('或者用自己的话回答'), {
      target: { value: '先做最近两个项目的页面' },
    });
    fireEvent.click(screen.getByRole('button', { name: '切换到长期大目标' }));

    expect(store.getState().w1Session.stage).toBe('goal_stage_qa');
    expect(store.getState().w1Session.messages).toEqual(conversation);
    expect(screen.getByLabelText('写下此刻的想法')).toHaveValue('先做最近两个项目的页面');
    expect(callCount()).toBe(1);
  });

  it('switches from goal Q&A and resumes with the original context when the editor is empty', async () => {
    const prompts: unknown[] = [];
    const { store } = await createSeededTestStore({
      apiKey: 'sk-mode-switch',
      disclosureAccepted: true,
      handlers: [
        () => wrapDeepSeekFrame(makeQuestionPayload('表格模板已经有了吗？', ['有模板', '用空白表'])),
        (_url, body) => {
          prompts.push(body);
          return wrapDeepSeekFrame(makeActionPayload(null, '填好汇总表'));
        },
      ],
    });
    store.getState().startW1Mode('long_term_goal');
    render(<App store={store} />);

    fireEvent.change(screen.getByLabelText('写下此刻的想法'), { target: { value: '整理店里当月的库存汇总表' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByText('表格模板已经有了吗？');
    fireEvent.click(screen.getByRole('button', { name: '切换到眼前一件事' }));

    await screen.findByRole('heading', { name: '当前行动确认卡' });
    expect(store.getState().w1Session.mode).toBe('single_task');
    expect(JSON.stringify(prompts)).toContain('整理店里当月的库存汇总表');
  });

  it('UI-W1-02 & UI-W1-03: renders empathy line, single question, 2-4 options, and keeps escape button always available on round 1', async () => {
    const { store, callCount } = await createSeededTestStore({
      apiKey: 'sk-qa',
      disclosureAccepted: true,
      handlers: [
        () =>
          wrapDeepSeekFrame(
            makeQuestionPayload('这周想先推进哪一块？', ['整理资料', '写初稿'], false),
          ),
        () => wrapDeepSeekFrame(makeActionPayload(null, '逃生草案')),
      ],
    });

    render(<App store={store} />);
    await waitFor(() => expect(store.getState().hydrated).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    // 第 1 轮尚未提交前，「不用问了，先出草案」就已经常驻可见
    expect(screen.getByRole('button', { name: '不用问了，先出草案' })).toBeEnabled();

    fireEvent.change(screen.getByLabelText(/写下此刻的想法/), {
      target: { value: '我想写一个产品介绍页' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(screen.getByText('这周想先推进哪一块？')).toBeInTheDocument();
    });
    expect(screen.getByText('我们先不急，理清这一步就好。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '整理资料' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '写初稿' })).toBeInTheDocument();

    // 即使 allow_skip_to_draft=false，逃生按钮依然可用并直接生成草案
    const escapeBtn = screen.getByRole('button', { name: '不用问了，先出草案' });
    expect(escapeBtn).toBeEnabled();
    fireEvent.click(escapeBtn);

    await waitFor(() => {
      expect(store.getState().actionDraft).not.toBeNull();
    });
    expect(callCount()).toBe(2);
    expect(screen.getByText('当前行动确认卡')).toBeInTheDocument();
  });

  it('UI-W1-04: supports brain_dump pick_one item selection and mode switching before proceeding', async () => {
    const { store, callCount } = await createSeededTestStore({
      apiKey: 'sk-dump',
      disclosureAccepted: true,
      handlers: [
        () =>
          wrapDeepSeekFrame(
            makeQuestionPayload('先把最压心头的几件事倒出来吧', ['写季度复盘', '收拾书桌']),
          ),
        () =>
          wrapDeepSeekFrame(
            makeQuestionPayload('挑一件今天最想先卸下的事：', ['写季度复盘', '收拾书桌']),
          ),
        () => wrapDeepSeekFrame(makeSkeletonPayload('完成年度技术沉淀')),
      ],
    });

    store.getState().startW1Mode('brain_dump');
    renderWithStore(<QAPanel onOpenSettings={vi.fn()} />, store);

    fireEvent.change(screen.getByLabelText(/写下此刻的想法/), {
      target: { value: '季度复盘没写，桌子也很乱' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(screen.getByText('先把最压心头的几件事倒出来吧')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '写季度复盘' }));
    await waitFor(() => expect(screen.getByText('挑一件今天最想先卸下的事：')).toBeInTheDocument());

    // 点击选一件事，再把建议模式从默认 single_task 切换为 long_term_goal（不提前发请求）
    fireEvent.click(screen.getByRole('button', { name: '写季度复盘' }));
    expect(screen.getByText('已挑出这一件事')).toBeInTheDocument();
    expect(callCount()).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: '长期大目标' }));
    expect(store.getState().w1Session.suggestedTargetMode).toBe('long_term_goal');
    expect(store.getState().w1Session.stage).toBe('goal_stage_qa');
    expect(callCount()).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: '就先处理这件，继续梳理' }));
    await waitFor(() => {
      expect(store.getState().skeletonDraft).not.toBeNull();
    });
    expect(callCount()).toBe(3);
  });

  it('UI-W1-05 & UI-W1-06: cancels loading request while preserving draft, and handles API_KEY_MISSING / NETWORK_ERROR with retry', async () => {
    const pendingHolder: { resolve?: (val: unknown) => void } = {};
    const { store, callCount } = await createSeededTestStore({
      apiKey: null,
      disclosureAccepted: true,
      handlers: [
        () =>
          new Promise((resolve) => {
            pendingHolder.resolve = resolve;
          }),
        () => {
          throw new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Offline' });
        },
        () => wrapDeepSeekFrame(makeQuestionPayload('恢复连接了，我们继续？', ['继续', '直接出草案'])),
      ],
    });

    const onOpenSettings = vi.fn();
    store.getState().startW1Mode('single_task');
    renderWithStore(<QAPanel onOpenSettings={onOpenSettings} />, store);

    // 1. 缺 Key 拦截并保留输入
    const textarea = screen.getByLabelText(/写下此刻的想法/);
    fireEvent.change(textarea, { target: { value: '我想写一段周报' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '去设置填写 Key' })).toBeInTheDocument();
    });
    expect(callCount()).toBe(0);
    expect(store.getState().w1InputDraft).toBe('我想写一段周报');
    fireEvent.click(screen.getByRole('button', { name: '去设置填写 Key' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    // 2. 填上 Key 后发请求 -> 加载态可取消且保留输入
    await store.getState().saveApiKey('sk-now-ready');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(screen.getByText(/正在帮你梳理头绪/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(store.getState().w1Loading).toBe(false);
    expect(store.getState().w1InputDraft).toBe('我想写一段周报');
    // 释放挂起的 Promise 不会污染状态
    pendingHolder.resolve?.(wrapDeepSeekFrame(makeQuestionPayload('迟到响应', ['A', 'B'])));

    // 3. 断网报错保留输入并支持重试成功
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    });
    expect(store.getState().w1InputDraft).toBe('我想写一段周报');

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('恢复连接了，我们继续？')).toBeInTheDocument();
    });
  });

  it('UI-W1-07: forwards #w1-post-pick-input extra context when proceeding after brain_dump pick', async () => {
    const capturedBodies: string[] = [];
    const { store } = await createSeededTestStore({
      apiKey: 'sk-dump-extra',
      disclosureAccepted: true,
      handlers: [
        () =>
          wrapDeepSeekFrame(
            makeQuestionPayload('先把最压心头的几件事倒出来吧', ['学日语', '收拾书桌']),
          ),
        () =>
          wrapDeepSeekFrame(
            makeQuestionPayload('挑一件今天最想先卸下的事：', ['学日语', '收拾书桌']),
          ),
        (_url, body) => {
          capturedBodies.push(JSON.stringify(body));
          return wrapDeepSeekFrame(makeActionPayload(null, '带补充限制的草案'));
        },
      ],
    });

    store.getState().startW1Mode('brain_dump');
    renderWithStore(<QAPanel onOpenSettings={vi.fn()} />, store);

    fireEvent.change(screen.getByLabelText(/写下此刻的想法/), {
      target: { value: '事情好多' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(screen.getByText('先把最压心头的几件事倒出来吧')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '学日语' }));
    await waitFor(() => expect(screen.getByText('挑一件今天最想先卸下的事：')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '学日语' }));
    expect(screen.getByText('已挑出这一件事')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/补充一句背景或限制/), {
      target: { value: '今天只有下班后 30 分钟且没有电脑' },
    });
    fireEvent.click(screen.getByRole('button', { name: '就先处理这件，继续梳理' }));

    await waitFor(() => {
      expect(store.getState().actionDraft).not.toBeNull();
    });
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]).toContain('今天只有下班后 30 分钟且没有电脑');
  });

  it('UI-W1-08: sends edited draft and never rolls back to stale input when clicking 重试 after an error', async () => {
    const capturedBodies: string[] = [];
    const { store } = await createSeededTestStore({
      apiKey: 'sk-retry-edit',
      disclosureAccepted: true,
      handlers: [
        (_url, body) => {
          capturedBodies.push(JSON.stringify(body));
          throw new HttpAdapterError({
            code: 'HTTP_ERROR',
            status: 500,
            message: 'Server 500 #1',
          });
        },
        (_url, body) => {
          capturedBodies.push(JSON.stringify(body));
          throw new HttpAdapterError({
            code: 'HTTP_ERROR',
            status: 500,
            message: 'Server 500 #2',
          });
        },
        (_url, body) => {
          capturedBodies.push(JSON.stringify(body));
          return wrapDeepSeekFrame(makeQuestionPayload('已收到修改后的输入', ['继续', '直接出草案']));
        },
      ],
    });

    store.getState().startW1Mode('single_task');
    renderWithStore(<QAPanel onOpenSettings={vi.fn()} />, store);

    const textarea = screen.getByLabelText(/写下此刻的想法/) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '原始错别字输入' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    });
    expect(capturedBodies[0]).toContain('原始错别字输入');

    // 用户在报错后修改输入框内容，再点击「重试」
    fireEvent.change(textarea, { target: { value: '用户修正后的输入' } });
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    // 即使第二次请求也 500 失败，发出的必须是新输入，且不能把输入框覆写回旧文本
    await waitFor(() => {
      expect(capturedBodies).toHaveLength(2);
    });
    expect(capturedBodies[1]).toContain('用户修正后的输入');
    expect(capturedBodies[1]).not.toContain('原始错别字输入');
    expect(textarea.value).toBe('用户修正后的输入');
    expect(store.getState().w1InputDraft).toBe('用户修正后的输入');

    // 再次点击「重试」成功，同样以新输入完成梳理
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(screen.getByText('已收到修改后的输入')).toBeInTheDocument();
    });
    expect(capturedBodies[2]).toContain('用户修正后的输入');
    expect(capturedBodies[2]).not.toContain('原始错别字输入');
  });
});
