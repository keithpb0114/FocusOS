export const ALL_GOAL_SLOTS = ['domain_scene', 'current_level', 'weekly_budget', 'horizon', 'success_bar'] as const
export type GoalSlot = (typeof ALL_GOAL_SLOTS)[number]

export type InteractiveWidget =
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

export type CoachWidget = Exclude<InteractiveWidget, { kind: 'weekly_rhythm' }>
export type ThoughtWidget = Exclude<CoachWidget, { kind: 'slider_group' }>
