export const ALL_GOAL_SLOTS = ['domain_scene', 'current_level', 'weekly_budget', 'horizon', 'success_bar'] as const
export type GoalSlot = (typeof ALL_GOAL_SLOTS)[number]

export interface BeliefItem {
  key: string
  label: string
  value: string
  source?: 'ai' | 'user'
}
export interface ReactStep {
  observation: string
  thought: string
  action_label: string
}

export type InteractiveWidget =
  | {
      kind: 'thought_map'
      title: string
      center: string
      branches: { kind: 'core' | 'worry' | 'defer' | 'outlet'; label: string }[]
    }
  | {
      kind: 'resistance_meter'
      title: string
      level: number
      blocker_name: string
      reframe: string
      tiny_options: { title: string; est_minutes: number }[]
    }
  | {
      kind: 'chip_matrix'
      title: string
      groups: {
        id: string
        label: string
        multi?: boolean
        options: string[]
        allow_custom?: boolean
      }[]
    }
  | {
      kind: 'slider_group'
      title: string
      sliders: {
        id: string
        label: string
        min: number
        max: number
        step: number
        default_value: number
        unit: string
      }[]
      summary_hint?: string
    }
  | {
      kind: 'tradeoff_cards'
      title: string
      options: {
        id: string
        title: string
        badge?: string
        summary: string
        commitment: string
        outcome: string
        risk?: string
      }[]
    }
  | {
      kind: 'weekly_rhythm'
      title: string
      days: {
        label: string
        focus: string
        duration: string
      }[]
    }

export interface HandoffProposal {
  target_mode: 'single_task' | 'long_term_goal'
  title: string
  summary: string
  carried_context: string
  reason: string
}

export type CoachWidget = Extract<InteractiveWidget, { kind: 'chip_matrix' | 'tradeoff_cards' | 'slider_group' }>
export type ThoughtWidget = Exclude<InteractiveWidget, { kind: 'weekly_rhythm' | 'slider_group' }>
