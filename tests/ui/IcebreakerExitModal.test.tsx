import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IcebreakerExitModal } from '../../src/ui/components/IcebreakerExitModal';
import {
  createSeededTestStore,
  makeActionPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

async function prepareCommittedPlan() {
  const ctx = await createSeededTestStore({
    apiKey: 'sk-ice',
    disclosureAccepted: true,
    handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '破冰出口'))],
  });
  ctx.store.getState().startW1Mode('single_task');
  await ctx.store.getState().escapeToDraft('整理书架');
  await ctx.store.getState().commitActionCard();
  return ctx;
}

describe('IcebreakerExitModal', () => {
  it('UI-ICE-01 & UI-ICE-02: renders all three exits and starts first step timer', async () => {
    const { store } = await prepareCommittedPlan();
    renderWithStore(<IcebreakerExitModal />, store);

    expect(screen.getByRole('button', { name: '立刻开始第一步' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放进今天的某个时段' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '先存着，稍后再说' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '立刻开始第一步' }));

    await waitFor(() => {
      expect(store.getState().activeView).toBe('timer');
    });
    expect(store.getState().isIcebreakerModalOpen).toBe(false);
    expect(store.getState().activeTimer?.status).toBe('running');
  });

  it('UI-ICE-03: schedules into selected afternoon slot and opens schedule view', async () => {
    const { store } = await prepareCommittedPlan();
    renderWithStore(<IcebreakerExitModal />, store);

    fireEvent.click(screen.getByRole('button', { name: '下午' }));
    fireEvent.click(screen.getByRole('button', { name: '放进今天的某个时段' }));

    await waitFor(() => {
      expect(store.getState().activeView).toBe('schedule');
    });
    expect(store.getState().todayScheduleBlocks).toHaveLength(1);
    expect(store.getState().todayScheduleBlocks[0].slot_type).toBe('afternoon');
  });

  it('UI-ICE-04: saves for later and returns to home view', async () => {
    const { store } = await prepareCommittedPlan();
    renderWithStore(<IcebreakerExitModal />, store);

    fireEvent.click(screen.getByRole('button', { name: '先存着，稍后再说' }));

    await waitFor(() => {
      expect(store.getState().activeView).toBe('home');
    });
    expect(store.getState().isIcebreakerModalOpen).toBe(false);
    expect(store.getState().goalTree.looseTasks).toHaveLength(1);
  });
});
