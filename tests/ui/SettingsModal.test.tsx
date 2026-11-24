import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import {
  createSeededTestStore,
  makeActionPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('SettingsModal', () => {
  it('UI-SET-01 & UI-SET-02: validates blank API key, saves trimmed key, and clears key', async () => {
    const { store } = await createSeededTestStore();

    renderWithStore(
      <SettingsModal isOpen onClose={vi.fn()} onOpenDisclosurePreview={vi.fn()} />,
      store,
    );

    const input = screen.getByLabelText(/DeepSeek API Key/);
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存 Key' }));

    await waitFor(() => {
      expect(screen.getByText(/不能为空白字符/)).toBeInTheDocument();
    });
    expect(store.getState().settings.api_key).toBeNull();

    // 填入有效 Key（含前后空格）
    fireEvent.change(input, { target: { value: '  sk-valid-123  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存 Key' }));

    await waitFor(() => {
      expect(store.getState().settings.api_key).toBe('sk-valid-123');
    });
    expect(screen.getByText(/API Key 已保存在本机/)).toBeInTheDocument();

    // 清除 Key
    fireEvent.click(screen.getByRole('button', { name: '清除 Key' }));
    await waitFor(() => {
      expect(store.getState().settings.api_key).toBeNull();
    });
    expect(screen.getByText(/已从本机清除 DeepSeek API Key/)).toBeInTheDocument();
  });

  it('UI-SET-03: clears business data with confirmation while preserving API key and disclosure state', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-keep-after-clear',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '待清空数据'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('临时任务');
    await store.getState().commitActionCard();
    expect(store.getState().goalTree.looseTasks).toHaveLength(1);

    renderWithStore(
      <SettingsModal isOpen onClose={vi.fn()} onOpenDisclosurePreview={vi.fn()} />,
      store,
    );

    fireEvent.click(screen.getByRole('button', { name: '清空业务数据' }));
    expect(screen.getByText(/确认清空本机全部目标/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认清空' }));

    await waitFor(() => {
      expect(store.getState().goalTree.looseTasks).toHaveLength(0);
    });
    expect(store.getState().settings.api_key).toBe('sk-keep-after-clear');
    expect(store.getState().settings.disclosure_accepted).toBe(true);
  });

  it('UI-SET-04 & UI-SET-05: displays & resets disclosure state without deleting key, and contains zero forbidden copy', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-stay-safe',
      disclosureAccepted: true,
      disclosureAcceptedAt: '2026-11-22T09:30:00.000Z',
    });

    const onOpenPreview = vi.fn();
    renderWithStore(
      <SettingsModal isOpen onClose={vi.fn()} onOpenDisclosurePreview={onOpenPreview} />,
      store,
    );

    const dialog = screen.getByRole('dialog', { name: '本机设置' });
    expect(within(dialog).getByText('已确认')).toBeInTheDocument();
    expect(within(dialog).getByText(/2026-11-22T09:30:00.000Z/)).toBeInTheDocument();

    // 静态+DOM 禁词核查
    expect(dialog.textContent).not.toMatch(/加密保护|加密存储|已逾期|拖延是不对的/);

    fireEvent.click(within(dialog).getByRole('button', { name: '查看联网披露说明' }));
    expect(onOpenPreview).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: '重置披露状态' }));
    await waitFor(() => {
      expect(store.getState().settings.disclosure_accepted).toBe(false);
    });
    expect(store.getState().settings.api_key).toBe('sk-stay-safe');
    expect(within(dialog).getByText('未确认')).toBeInTheDocument();
    expect(within(dialog).getByText(/已重置联网透明披露状态/)).toBeInTheDocument();
  });

  it('UI-SET-06: clears localNotice when resetting disclosure right after clearing business data', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-clear-then-reset',
      disclosureAccepted: true,
    });

    renderWithStore(
      <SettingsModal isOpen onClose={vi.fn()} onOpenDisclosurePreview={vi.fn()} />,
      store,
    );

    const dialog = screen.getByRole('dialog', { name: '本机设置' });
    fireEvent.click(within(dialog).getByRole('button', { name: '清空业务数据' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认清空' }));

    await waitFor(() => {
      expect(within(dialog).getByText(/已清空全部业务数据/)).toBeInTheDocument();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: '重置披露状态' }));
    await waitFor(() => {
      expect(within(dialog).getByText(/已重置联网透明披露状态/)).toBeInTheDocument();
    });
    expect(within(dialog).queryByText(/已清空全部业务数据/)).not.toBeInTheDocument();
  });

  it('UI-SET-07: records AI workflow debug logs (including silent repair attempts), expands details, and clears logs', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-debug-log',
      disclosureAccepted: true,
      handlers: [
        // 首次返回抽象动词触发静默修复，第 2 次返回合法行动卡
        () =>
          wrapDeepSeekFrame({
            frame_type: 'action_card',
            empathy_line: '输入已经加密保护。',
            action_card: {
              target_stage_id: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '测试任务',
                  is_primary: true,
                  micro_steps: [
                    { title: '先思考一下整体结构', est_minutes: 5 },
                    { title: '打开文档写下两行', est_minutes: 5 },
                  ],
                },
              ],
              initial_background_summary: '调试日志测试摘要',
            },
          }),
        () => wrapDeepSeekFrame(makeActionPayload(null, '修复后通过的调试日志摘要')),
      ],
    });

    store.getState().clearDebugLogs();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('测试调试日志采集');
    expect(store.getState().debugLogs).toHaveLength(1);
    expect(store.getState().debugLogs[0].outcome).toBe('repaired');
    expect(store.getState().debugLogs[0].totalAttempts).toBe(2);

    renderWithStore(
      <SettingsModal isOpen onClose={vi.fn()} onOpenDisclosurePreview={vi.fn()} />,
      store,
    );

    const dialog = screen.getByRole('dialog', { name: '本机设置' });
    expect(within(dialog).getByText('最近 1 条记录')).toBeInTheDocument();
    expect(within(dialog).getByText('含 1 次静默修复')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '展开日志明细' }));
    expect(within(dialog).getByText('静默修复通过')).toBeInTheDocument();
    expect(within(dialog).getByText(/第 2 次请求（静默修复重试）/)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('加密保护');
    expect(store.getState().debugLogs[0].attempts[0].rawResponseContent).toContain('加密保护');

    fireEvent.click(within(dialog).getByRole('button', { name: '清空调试日志' }));
    await waitFor(() => {
      expect(store.getState().debugLogs).toHaveLength(0);
    });
    expect(within(dialog).getByText('最近 0 条记录')).toBeInTheDocument();
  });
});
