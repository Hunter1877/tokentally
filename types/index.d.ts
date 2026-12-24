export type TallyDay = {
  date: string
  tokens: number
  replies: number
  messages: number
  cost_usd: number
  co2_kg: number
  water_l: number
  models: Record<string, number>
}

export type TallyRow = {
  name: string
  tokens: number
  replies: number
  output: number
  cost_usd: number
  co2_kg: number
  water_l: number
}

export type TallySummary = {
  tokens: number
  input: number
  cache_write: number
  cache_read: number
  output: number
  replies: number
  messages: number
  active_days: number
  span_days: number
  current_streak: number
  longest_streak: number
  subagent_tokens: number
  cost_usd: number
  energy_kwh: number
  co2_kg: number
  co2_kg_low: number
  co2_kg_high: number
  water_l: number
  water_l_low: number
  water_l_high: number
  first_day: string
  today: string
}

export type TallyStats = {
  generated: string
  files_scanned: number
  summary: TallySummary
  days: TallyDay[]
  models: TallyRow[]
  projects: TallyRow[]
  /** Tokens per 5-minute slot over the last 24 hours: [slot start in epoch seconds, tokens]. Absent in stats written before 0.2.7. */
  recent?: [number, number][]
}

export type TallyStatKey =
  | 'tokens'
  | 'cost'
  | 'carbon'
  | 'water'
  | 'messages'
  | 'active'
  | 'streak'
  | 'calendar'
  | 'perday'
  | 'models'
  | 'projects'

export type TallySettings = {
  model: 'haiku' | 'sonnet'
  recap: boolean
  accent: 'teal' | 'violet' | 'orange' | 'cherry'
  appearance: 'auto' | 'dark' | 'light'
  density: 'comfortable' | 'compact'
  chartDays: '14' | '30' | '60' | '90'
  /** Which days the totals add up: all of them, or the last 7, 30, 90 or 365. */
  totalRange: 'all' | '7' | '30' | '90' | '365'
  /** Show the bar above the prompt. */
  band: boolean
  /** What the bar's status line counts: since local midnight, or the last 24 hours. */
  dayLine: 'today' | '24h'
  show: Record<TallyStatKey, boolean>
}

export type TallyUi = {
  view: 'stats' | 'settings'
  /** What the bar above the prompt has opened under itself. */
  panel: 'none' | 'details' | 'settings'
  isBusy: boolean
  error: string
  recap: string
  recapBy: string
}

declare module 'claude-code' {
  interface PluginState {
    tokentally: {
      stats: Shaped<TallyStats | null>
      settings: Shaped<TallySettings>
      ui: Shaped<TallyUi>
    }
  }
}
