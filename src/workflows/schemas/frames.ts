import { z } from 'zod';

export const FRAME_TYPES = [
  'question',
  'skeleton_card',
  'action_card',
  'split_card',
  'diff_card',
] as const;

export type FrameType = (typeof FRAME_TYPES)[number];

/**
 * Slice 2/3 预留：目标背景活档案增量补丁（W2 第 2 次卡点 / W3 沟通）
 */
export const BackgroundPatchSchema = z.object({
  has_update: z.boolean(),
  change_note: z.string().trim(),
  merged_summary: z.string().trim(),
});

export type BackgroundPatch = z.infer<typeof BackgroundPatchSchema>;

/**
 * 1. question 帧（每轮单问 + 2–4 个快捷选项）
 */
export const QuestionPayloadSchema = z.object({
  text: z.string().trim(),
  quick_options: z.array(z.string().trim()),
  allow_skip_to_draft: z.boolean().optional().default(true),
  question_kind: z.enum(['clarify', 'pick_one']).optional(),
  suggested_mode_switch: z.enum(['long_term_goal', 'single_task']).nullable().optional(),
});

export type QuestionPayload = z.infer<typeof QuestionPayloadSchema>;

export const QuestionFrameSchema = z.object({
  frame_type: z.literal('question'),
  empathy_line: z
    .string()
    .nullish()
    .transform((value) => (value ?? '').trim()),
  question: QuestionPayloadSchema,
  background_patch: BackgroundPatchSchema.nullish().optional(),
});

export type QuestionFrame = z.infer<typeof QuestionFrameSchema>;

/**
 * 2. skeleton_card 帧（长期大目标阶段骨架卡，严禁泄露 tasks/micro_steps）
 */
export const SkeletonStageSchema = z.strictObject({
  temp_id: z.string().trim(),
  title: z.string().trim(),
  done_signal: z.string().trim(),
  recommended_first: z.boolean().optional().default(false),
});

export type SkeletonStage = z.infer<typeof SkeletonStageSchema>;

export const SkeletonCardPayloadSchema = z.strictObject({
  goal_title: z.string().trim(),
  stages: z.array(SkeletonStageSchema),
});

export type SkeletonCardPayload = z.infer<typeof SkeletonCardPayloadSchema>;

export const SkeletonCardFrameSchema = z.strictObject({
  frame_type: z.literal('skeleton_card'),
  empathy_line: z
    .string()
    .nullish()
    .transform((value) => (value ?? '').trim()),
  skeleton_card: SkeletonCardPayloadSchema,
  background_patch: BackgroundPatchSchema.nullish().optional(),
});

export type SkeletonCardFrame = z.infer<typeof SkeletonCardFrameSchema>;

/**
 * 3. action_card 帧（当前行动确认卡，非主任务可省略或传 [] 的 micro_steps）
 */
export const MicroStepDraftSchema = z.object({
  title: z.string().trim(),
  est_minutes: z.number(),
});

export type MicroStepDraft = z.infer<typeof MicroStepDraftSchema>;

export const ActionTaskDraftSchema = z.object({
  temp_id: z.string().trim(),
  title: z.string().trim(),
  is_primary: z.boolean(),
  micro_steps: z
    .array(MicroStepDraftSchema)
    .nullish()
    .transform((value) => value ?? []),
});

export type ActionTaskDraft = z.infer<typeof ActionTaskDraftSchema>;

export const ActionCardPayloadSchema = z.object({
  target_stage_id: z
    .string()
    .nullish()
    .transform((value) => {
      if (value === undefined || value === null) {
        return null;
      }
      const trimmed = value.trim();
      return trimmed.length === 0 ? null : trimmed;
    }),
  tasks: z.array(ActionTaskDraftSchema),
  initial_background_summary: z.string().trim(),
});

export type ActionCardPayload = z.infer<typeof ActionCardPayloadSchema>;

export const ActionCardFrameSchema = z.object({
  frame_type: z.literal('action_card'),
  empathy_line: z
    .string()
    .nullish()
    .transform((value) => (value ?? '').trim()),
  action_card: ActionCardPayloadSchema,
  background_patch: BackgroundPatchSchema.nullish().optional(),
});

export type ActionCardFrame = z.infer<typeof ActionCardFrameSchema>;

/**
 * 4. split_card 预留帧（Slice 2 W2 步骤降维再拆细）
 */
export const SplitCardPayloadSchema = z.object({
  source_step_id: z.string().trim(),
  replacement_steps: z.array(MicroStepDraftSchema),
});

export type SplitCardPayload = z.infer<typeof SplitCardPayloadSchema>;

export const SplitCardFrameSchema = z.object({
  frame_type: z.literal('split_card'),
  empathy_line: z
    .string()
    .nullish()
    .transform((value) => (value ?? '').trim()),
  split_card: SplitCardPayloadSchema,
  background_patch: BackgroundPatchSchema.nullish().optional(),
});

export type SplitCardFrame = z.infer<typeof SplitCardFrameSchema>;

/**
 * 5. diff_card 预留帧（Slice 3 W3 随时沟通调整差异确认卡）
 */
export const DiffOperationTypeSchema = z.enum(['add', 'update', 'delete', 'reorder']);
export type DiffOperationType = z.infer<typeof DiffOperationTypeSchema>;

export const DiffEntityTypeSchema = z.enum(['goal', 'stage', 'task', 'micro_step']);
export type DiffEntityType = z.infer<typeof DiffEntityTypeSchema>;

export const DiffOperationSchema = z.object({
  op: DiffOperationTypeSchema,
  entity_type: DiffEntityTypeSchema,
  target_id: z.string().trim(),
  payload: z.record(z.string(), z.unknown()),
});

export type DiffOperation = z.infer<typeof DiffOperationSchema>;

export const DiffCardPayloadSchema = z.object({
  summary: z.string().trim(),
  operations: z.array(DiffOperationSchema),
  affected_schedule_task_ids: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? []),
});

export type DiffCardPayload = z.infer<typeof DiffCardPayloadSchema>;

export const DiffCardFrameSchema = z.object({
  frame_type: z.literal('diff_card'),
  empathy_line: z
    .string()
    .nullish()
    .transform((value) => (value ?? '').trim()),
  diff_card: DiffCardPayloadSchema,
  background_patch: BackgroundPatchSchema.nullish().optional(),
});

export type DiffCardFrame = z.infer<typeof DiffCardFrameSchema>;

/**
 * W1 阶段允许的输出帧联合 Schema
 */
export const W1OutputFrameSchema = z.discriminatedUnion('frame_type', [
  QuestionFrameSchema,
  SkeletonCardFrameSchema,
  ActionCardFrameSchema,
]);

export type W1OutputFrame = z.infer<typeof W1OutputFrameSchema>;

/**
 * 全量工作流帧联合 Schema（含 W2/W3 预留帧）
 */
export const WorkflowFrameSchema = z.discriminatedUnion('frame_type', [
  QuestionFrameSchema,
  SkeletonCardFrameSchema,
  ActionCardFrameSchema,
  SplitCardFrameSchema,
  DiffCardFrameSchema,
]);

export type WorkflowFrame = z.infer<typeof WorkflowFrameSchema>;
