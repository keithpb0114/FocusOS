import { useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  ACTION_MAX_MICRO_STEPS,
  ACTION_MAX_TASKS,
  createEntityId,
  W2_BLOCKER_OPTIONS,
  W2_BLOCKER_QUESTION,
  type ActionCardPayload,
  type MicroStepDraft,
  type SplitCardPayload,
  type W2SessionState,
} from '../../orchestrator';
import { useAppStore } from '../store/FocusStoreContext';
import { CALM_SURFACE_CLASSES } from '../theme/tokens';

const secondaryButton = `${CALM_SURFACE_CLASSES.secondaryButton} px-3 py-2 text-sm`;
const primaryButton = `${CALM_SURFACE_CLASSES.primaryButton} px-4 py-2 text-sm font-medium`;

interface StepEditorProps {
  steps: MicroStepDraft[];
  maxSteps: number;
  minutes: readonly [number, number];
  busy: boolean;
  onChange: (steps: MicroStepDraft[]) => void;
}

function StepEditor({ steps, maxSteps, minutes, busy, onChange }: StepEditorProps) {
  const [minMinutes, maxMinutes] = minutes;
  function updateStep(index: number, patch: Partial<MicroStepDraft>) {
    onChange(steps.map((step, i) => i === index ? { ...step, ...patch } : step));
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">建议每步 {minMinutes}–{maxMinutes} 分钟</p>
      {steps.map((step, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">第 {index + 1} 步</span>
          <input
            aria-label={`步骤 ${index + 1} 标题`}
            type="text"
            value={step.title}
            disabled={busy}
            onChange={(event) => updateStep(index, { title: event.target.value })}
            className={`${CALM_SURFACE_CLASSES.input} min-w-[10rem] flex-1`}
          />
          <input
            aria-label={`步骤 ${index + 1} 预计分钟`}
            type="number"
            min={1}
            step={1}
            value={Number.isNaN(step.est_minutes) ? '' : step.est_minutes}
            disabled={busy}
            onChange={(event) => updateStep(index, { est_minutes: event.target.valueAsNumber })}
            className="w-20 rounded-xl border border-[#E7E5E0] bg-white px-2.5 py-2 text-center text-sm"
          />
          <button
            type="button"
            aria-label={`删除步骤 ${index + 1}`}
            disabled={busy || steps.length <= 2}
            onClick={() => onChange(steps.filter((_, i) => i !== index))}
            className={secondaryButton}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={busy || steps.length >= maxSteps}
        onClick={() => onChange([...steps, { title: '', est_minutes: minMinutes }])}
        className={`${secondaryButton} inline-flex items-center gap-1.5`}
      >
        <Plus className="h-4 w-4" aria-hidden="true" /> 新增步骤
      </button>
    </div>
  );
}

type ConfirmCard = (card: SplitCardPayload | ActionCardPayload, syncSummary: boolean) => Promise<boolean>;

interface ConfirmProps<Stage extends 'split_confirm_card' | 'expansion_confirm_card'> {
  session: Extract<W2SessionState, { stage: Stage }>;
  busy: boolean;
  confirm: ConfirmCard;
}

function SplitConfirmation({ session, busy, confirm }: ConfirmProps<'split_confirm_card'>) {
  const [steps, setSteps] = useState(session.card.replacement_steps);
  const [syncSummary, setSyncSummary] = useState(true);
  const patch = session.backgroundPatch;
  return (
    <>
      <StepEditor
        steps={steps}
        busy={busy}
        maxSteps={session.context.maxReplacementSteps ?? 3}
        minutes={[2, 5]}
        onChange={setSteps}
      />
      {patch?.has_update && (
        <div className={`${CALM_SURFACE_CLASSES.softPanel} space-y-1.5 px-3 py-2.5 text-sm text-slate-700`}>
          <label className="flex items-start gap-2 font-medium">
            <input
              type="checkbox"
              checked={syncSummary}
              disabled={busy}
              onChange={(event) => setSyncSummary(event.target.checked)}
              className="mt-0.5 accent-[#4F7A65]"
            />
            同步更新目标背景摘要
          </label>
          <p className="whitespace-pre-wrap pl-6">{patch.merged_summary}</p>
        </div>
      )}
      <div className="flex justify-end">
        <button
          type="button"
          disabled={busy}
          className={primaryButton}
          onClick={() => void confirm({ ...session.card, replacement_steps: steps }, syncSummary)}
        >
          {busy ? '正在保存…' : '确认替换'}
        </button>
      </div>
    </>
  );
}

function ExpansionConfirmation({ session, busy, confirm }: ConfirmProps<'expansion_confirm_card'>) {
  const [tasks, setTasks] = useState(session.card.tasks);
  const isStage = session.context.targetType === 'stage';
  return (
    <>
      {tasks.map((task, index) => (
        <div key={task.temp_id} className={`${CALM_SURFACE_CLASSES.softPanel} space-y-2 p-3`}>
          {isStage && (
            <div className="flex items-center gap-2">
              <input
                aria-label={`任务 ${index + 1} 名称`}
                value={task.title}
                disabled={busy}
                onChange={(event) => setTasks(tasks.map((item, i) =>
                  i === index ? { ...item, title: event.target.value } : item))}
                className={CALM_SURFACE_CLASSES.input}
              />
              {task.is_primary ? (
                <span className={`${CALM_SURFACE_CLASSES.sageBadge} shrink-0`}>首选任务</span>
              ) : (
                <button
                  type="button"
                  aria-label={`删除任务 ${index + 1}`}
                  disabled={busy || tasks.length <= 2}
                  onClick={() => setTasks(tasks.filter((_, i) => i !== index))}
                  className={secondaryButton}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {task.is_primary && (
            <StepEditor
              steps={task.micro_steps}
              busy={busy}
              maxSteps={ACTION_MAX_MICRO_STEPS}
              minutes={[5, 15]}
              onChange={(steps) => setTasks(tasks.map((item, i) =>
                i === index ? { ...item, micro_steps: steps } : item))}
            />
          )}
        </div>
      ))}
      <div className="flex flex-wrap justify-end gap-2">
        {isStage && (
          <button
            type="button"
            disabled={busy || tasks.length >= ACTION_MAX_TASKS}
            onClick={() => setTasks([...tasks, {
              temp_id: createEntityId(),
              title: '',
              is_primary: false,
              micro_steps: [],
            }])}
            className={secondaryButton}
          >
            新增任务
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          className={primaryButton}
          onClick={() => void confirm({ ...session.card, tasks }, false)}
        >
          {busy ? '正在保存…' : '确认展开'}
        </button>
      </div>
    </>
  );
}

function BlockerQuestion() {
  const answerW2Blocker = useAppStore((state) => state.answerW2Blocker);
  const [details, setDetails] = useState('');
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{W2_BLOCKER_QUESTION}</p>
      <label className="block text-xs text-slate-500">
        可以补充一句卡在哪儿（选填）
        <textarea
          rows={2}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          className={`${CALM_SURFACE_CLASSES.input} mt-1`}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {W2_BLOCKER_OPTIONS.map(({ kind, label }) => (
          <button key={kind} type="button" className={secondaryButton} onClick={() => void answerW2Blocker(kind, details)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ExpansionQuestion({ session }: { session: Extract<W2SessionState, { stage: 'clarifying_expansion' }> }) {
  const answerW2Expansion = useAppStore((state) => state.answerW2Expansion);
  const [input, setInput] = useState('');
  return (
    <div className="space-y-3">
      {session.empathyLine && <p className="text-sm text-slate-500">{session.empathyLine}</p>}
      <p className="text-sm font-medium">{session.question.text}</p>
      <div className="flex flex-wrap gap-2">
        {session.question.quick_options.map((option) => (
          <button key={option} type="button" className={secondaryButton} onClick={() => void answerW2Expansion(option)}>
            {option}
          </button>
        ))}
      </div>
      <label className="block text-xs text-slate-500">
        用自己的话回答
        <textarea
          rows={2}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          className={`${CALM_SURFACE_CLASSES.input} mt-1`}
        />
      </label>
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className={secondaryButton} onClick={() => void answerW2Expansion(input.trim() || undefined)}>
          不用问了，先出草案
        </button>
        <button type="button" className={primaryButton} disabled={!input.trim()} onClick={() => void answerW2Expansion(input)}>
          发送
        </button>
      </div>
    </div>
  );
}

export function W2SplitModal({ suspended, onOpenSettings }: { suspended: boolean; onOpenSettings: () => void }) {
  const { session, error, busy, hasApiKey, close, retry, confirm, openDisclosureModal } = useAppStore(
    useShallow((state) => ({
      session: state.w2Session,
      error: state.w2Error,
      busy: state.w2Busy,
      hasApiKey: Boolean(state.settings.api_key),
      close: state.closeW2,
      retry: state.retryW2,
      confirm: state.confirmW2,
      openDisclosureModal: state.openDisclosureModal,
    })),
  );
  const titleRef = useRef<HTMLHeadingElement>(null);
  const visible = session !== null && !suspended;
  useEffect(() => {
    if (visible) titleRef.current?.focus();
  }, [visible]);

  if (!session) return null;

  const isConfirmation = session.stage === 'split_confirm_card' || session.stage === 'expansion_confirm_card';
  const isSaving = isConfirmation && busy;
  const context = session.context;
  const isSplit = context.type === 'split_step';
  const requiresDisclosure = error?.code === 'DISCLOSURE_REQUIRED';
  const needsKey = error?.code === 'API_KEY_MISSING' || error?.status === 401 || error?.status === 403;
  return (
    <div
      hidden={suspended}
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="w2-modal-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !isSaving) close();
        }}
        className="max-h-[calc(100dvh-2rem)] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border border-[#E7E5E0] bg-white p-5 shadow-sm sm:p-6"
      >
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 id="w2-modal-title" ref={titleRef} tabIndex={-1} className="text-lg font-medium outline-none">
              {isSplit ? '再拆细一步' : '按需展开'}
            </h2>
            <p className="text-sm text-slate-500">
              {context.type === 'split_step' ? context.sourceStep.title : context.title}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭拆解"
            disabled={isSaving}
            onClick={close}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-[#F5F3EE] disabled:opacity-60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        {error && (
          <div role="alert" className={`${CALM_SURFACE_CLASSES.gentleNotice} flex flex-wrap items-center gap-2 p-3 text-sm`}>
            <p>{error.userMessage}</p>
            {requiresDisclosure && (
              <button type="button" className={secondaryButton} onClick={openDisclosureModal}>查看联网说明</button>
            )}
            {needsKey && (
              <button type="button" className={secondaryButton} onClick={onOpenSettings}>打开设置</button>
            )}
            {!requiresDisclosure && !isConfirmation && (error.retryable || (needsKey && hasApiKey)) && (
              <button type="button" className={secondaryButton} onClick={() => void retry()}>重试</button>
            )}
          </div>
        )}
        {session.stage === 'generating' && busy && (
          <p role="status" className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            正在生成草案…
          </p>
        )}
        {session.stage === 'diagnosing_blocker' && <BlockerQuestion />}
        {session.stage === 'clarifying_expansion' && <ExpansionQuestion session={session} />}
        {session.stage === 'split_confirm_card' && <SplitConfirmation session={session} busy={busy} confirm={confirm} />}
        {session.stage === 'expansion_confirm_card' && <ExpansionConfirmation session={session} busy={busy} confirm={confirm} />}
      </section>
    </div>
  );
}
