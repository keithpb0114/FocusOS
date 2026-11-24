import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import {
  createSeededTestStore,
  makeQuestionPayload,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('DisclosureModal', () => {
  it('UI-DIS-01 ~ UI-DIS-03: blocks first AI request until accepted, preserves input on cancel, and replays on accept', async () => {
    const { store, callCount } = await createSeededTestStore({
      apiKey: 'sk-disclosure-test',
      disclosureAccepted: false,
      handlers: [
        () => wrapDeepSeekFrame(makeQuestionPayload('今天想从哪一部分开始？', ['先写提纲', '先列清单'])),
      ],
    });

    render(<App store={store} />);
    await waitFor(() => {
      expect(store.getState().hydrated).toBe(true);
    });

    // 进入「眼前一件事」并输入文字
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    const textarea = screen.getByLabelText(/写下此刻的想法/);
    fireEvent.change(textarea, { target: { value: '整理下周分享提纲' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    // 硬拦截：0 HTTP 请求，弹出披露框，保留输入草稿
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '联网透明披露说明' })).toBeInTheDocument();
    });
    expect(callCount()).toBe(0);
    expect(store.getState().w1InputDraft).toBe('整理下周分享提纲');

    const dialog = screen.getByRole('dialog', { name: '联网透明披露说明' });
    expect(dialog.textContent).toContain('DeepSeek');
    expect(dialog.textContent).toContain('用户输入');
    expect(dialog.textContent).toContain('目标背景摘要');
    expect(dialog.textContent).toContain('当前节点上下文');
    expect(dialog.textContent).toContain('同级事项的进度');
    expect(dialog.textContent).not.toMatch(/加密保护|加密存储/);

    // 点击「暂不使用」：关闭弹窗，0 请求，输入仍保留在输入框中
    fireEvent.click(screen.getByRole('button', { name: '暂不使用' }));
    expect(screen.queryByRole('dialog', { name: '联网透明披露说明' })).not.toBeInTheDocument();
    expect(callCount()).toBe(0);
    expect(store.getState().settings.disclosure_accepted).toBe(false);
    expect((screen.getByLabelText(/写下此刻的想法/) as HTMLTextAreaElement).value).toBe(
      '整理下周分享提纲',
    );

    // 再次发送触发弹窗后点击「同意并继续」：持久化披露状态并自动续发挂起的提问
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '联网透明披露说明' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '同意并继续' }));

    await waitFor(() => {
      expect(callCount()).toBe(1);
    });
    expect(store.getState().settings.disclosure_accepted).toBe(true);
    expect(screen.getByText('今天想从哪一部分开始？')).toBeInTheDocument();
  });
});
