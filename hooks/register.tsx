import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type {
  TallyDay,
  TallyRow,
  TallySettings,
  TallyStatKey,
  TallyStats,
  TallyUi,
} from '../types'

const PANE = 'tokentally'

const STAT_LABELS: [TallyStatKey, string][] = [
  ['tokens', 'Tokens'],
  ['cost', 'API cost'],
  ['carbon', 'Carbon'],
  ['water', 'Water'],
  ['messages', 'Messages'],
  ['active', 'Active days'],
  ['streak', 'Streak'],
  ['calendar', 'Calendar'],
  ['perday', 'Tokens per day'],
  ['models', 'By model'],
  ['projects', 'By project'],
]

const DEFAULTS: TallySettings = {
  model: 'haiku',
  recap: true,
  accent: 'teal',
  appearance: 'auto',
  density: 'comfortable',
  chartDays: '30',
  totalRange: 'all',
  band: true,
  dayLine: 'today',
  show: {
    tokens: true,
    cost: true,
    carbon: true,
    water: true,
    messages: true,
    active: true,
    streak: true,
    calendar: true,
    perday: true,
    models: true,
    projects: true,
  },
}

const ACCENTS = {
  teal: '#3bb3c6',
  violet: '#a291f2',
  orange: '#e8925a',
  cherry: '#ec7fa0',
} as const
const ACCENT_NAMES: Record<TallySettings['accent'], string> = {
  teal: 'Teal',
  violet: 'Violet',
  orange: 'Orange',
  cherry: 'Cherry blossom',
}

/** One cell of the desktop's grid, in CSS pixels. */
const CELL_PX = 7.9

// Change a tag when the shape of its value changes: an earlier version's
// value is then declined and the initial one is used.
const stats = atom({ plugin: 'tokentally', key: 'stats' } as const, null, {
  shape: 'stats-1',
})
const settings = atom(
  { plugin: 'tokentally', key: 'settings' } as const,
  DEFAULTS,
  { shape: 'settings-2' },
)
const ui = atom(
  { plugin: 'tokentally', key: 'ui' } as const,
  { view: 'stats', panel: 'none', isBusy: false, error: '', recap: '', recapBy: '' } as TallyUi,
  { shape: 'ui-2' },
)

// ---------- totals over the chosen range ----------

type Totals = {
  tokens: number
  cost_usd: number
  co2_kg: number
  co2_kg_low: number
  co2_kg_high: number
  water_l: number
  water_l_low: number
  water_l_high: number
  messages: number
  replies: number
  active_days: number
  span_days: number
  /** Share of tokens that were cache reads; only known for all time. */
  cacheShare: number | null
  /** '' for all time, else a short tag such as '30d'. */
  tag: string
}

/** The totals the tiles and the bar show: all time, or the last N days counted back from today. */
const totalsOf = (st: TallyStats, range: TallySettings['totalRange'] | undefined): Totals => {
  const s = st.summary
  if (range === undefined || range === 'all') {
    return { ...s, cacheShare: s.cache_read / Math.max(1, s.tokens), tag: '' }
  }
  const n = Number(range)
  const cutoff = new Date(Date.parse(`${s.today}T00:00:00Z`) - (n - 1) * 86400000).toISOString().slice(0, 10)
  const days = st.days.filter(d => d.date >= cutoff && d.date <= s.today)
  const sum = (f: (d: TallyDay) => number) => days.reduce((a, d) => a + f(d), 0)
  const co2Kg = sum(d => d.co2_kg)
  const waterL = sum(d => d.water_l)
  // The day rows hold the central estimate only; the range keeps the all-time ratio.
  const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 1)
  return {
    tokens: sum(d => d.tokens),
    cost_usd: sum(d => d.cost_usd),
    co2_kg: co2Kg,
    co2_kg_low: co2Kg * ratio(s.co2_kg_low, s.co2_kg),
    co2_kg_high: co2Kg * ratio(s.co2_kg_high, s.co2_kg),
    water_l: waterL,
    water_l_low: waterL * ratio(s.water_l_low, s.water_l),
    water_l_high: waterL * ratio(s.water_l_high, s.water_l),
    messages: sum(d => d.messages),
    replies: sum(d => d.replies),
    active_days: days.filter(d => d.tokens > 0).length,
    span_days: Math.min(n, s.span_days),
    cacheShare: null,
    tag: `${n}d`,
  }
}

// ---------- formatting ----------

const short = (n: number): string => {
  const a = Math.abs(n)
  if (a >= 1e9) return `${(n / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B`
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`
  if (a >= 1e3) return `${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`
  return String(Math.round(n))
}
const commas = (n: number): string =>
  String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const usd = (n: number): string => {
  if (n >= 1000) return `$${commas(n)}`
  if (n >= 10) return `$${n.toFixed(0)}`
  if (n >= 0.01 || n === 0) return `$${n.toFixed(2)}`
  return '<$0.01'
}
const co2 = (kg: number): string =>
  kg < 1 ? `${Math.round(kg * 1000)} g` : `${kg < 100 ? kg.toFixed(1) : commas(kg)} kg`
const water = (l: number): string =>
  l < 1 ? `${Math.round(l * 1000)} mL` : `${l < 100 ? l.toFixed(1) : commas(l)} L`
const pct = (x: number): string => `${(x * 100).toFixed(x >= 0.995 ? 0 : 1)}%`
const clip = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s
const ago = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_MS = 86400000
const toDate = (s: string): Date => new Date(`${s}T00:00:00Z`)
const iso = (d: Date): string => d.toISOString().slice(0, 10)
const dayLabel = (s: string): string => {
  const d = toDate(s)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

// ---------- colour ----------

const parseHex = (h: string): number[] => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
/** `a` laid over `b` at strength `t` (1 is all `a`). */
const mix = (a: string, b: string, t: number): string => {
  const x = parseHex(a)
  const y = parseHex(b)
  return `#${x.map((v, i) => Math.round(v * t + (y[i] ?? 0) * (1 - t)).toString(16).padStart(2, '0')).join('')}`
}

/**
 * Every colour one place draws with. `bg`, `head` and `text` are absent where the panel takes Claude Code's own
 * colours (the side panel on "Match Claude Code"); the drawings always get real colours.
 */
type Palette = {
  bg: string | undefined
  head: string | undefined
  text: string | undefined
  dim: string
  edge: string
  hover: string
  accent: string
  chip: string
  chipText: string
  empty: string
  levels: string[]
  knobOff: string
  trackOff: string
}

const DARK_BG = '#141416'
const LIGHT_BG = '#f7f7f9'

function paletteFor(cfg: TallySettings, where: 'band' | 'pane'): Palette {
  const base = ACCENTS[cfg.accent]
  if (cfg.appearance === 'light') {
    const accent = mix(base, '#000000', 0.8)
    return {
      bg: LIGHT_BG,
      head: '#efeff3',
      text: '#1d1d22',
      dim: '#6b6b76',
      edge: '#dcdce3',
      hover: '#e5e5eb',
      accent,
      chip: mix(base, LIGHT_BG, 0.24),
      chipText: '#1d1d22',
      empty: '#e3e3ea',
      levels: [0.3, 0.52, 0.76, 1].map(t => mix(accent, LIGHT_BG, t)),
      knobOff: '#ffffff',
      trackOff: '#d6d6de',
    }
  }
  const dark: Palette = {
    bg: DARK_BG,
    head: '#1a1a1d',
    text: '#d4d4d8',
    dim: '#8b8b93',
    edge: '#2a2a2f',
    hover: '#2b2b2f',
    accent: base,
    chip: mix(base, DARK_BG, 0.24),
    chipText: '#f4f4f5',
    empty: '#232327',
    levels: [0.28, 0.48, 0.72, 1].map(t => mix(base, DARK_BG, t)),
    knobOff: '#8b8b93',
    trackOff: '#2c2c31',
  }
  if (cfg.appearance === 'dark' || where === 'band') return dark
  // The side panel on "Match Claude Code": no ground of its own, see-through greys that read on light or dark.
  return {
    ...dark,
    bg: undefined,
    head: undefined,
    text: undefined,
    edge: '#8b8b9355',
    hover: '#8b8b9322',
    empty: '#8b8b9333',
    levels: ['55', '88', 'bb', 'ff'].map(a => `${base}${a}`),
    chip: mix(base, DARK_BG, 0.42),
  }
}

// ---------- drawings (SVG text; pure, no `$`) ----------

const NS = 'xmlns="http://www.w3.org/2000/svg"'
const FONT = 'font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif"'

/** The tally mark: a 3 by 3 grid of days, darker for busier ones. */
function markSvg(p: Palette, isFaded = false): string {
  const pattern = [
    [1, 3, 2],
    [3, 4, 1],
    [2, 1, 4],
  ]
  const cells = pattern
    .flatMap((row, r) =>
      row.map((lvl, c) => `<rect x="${1 + c * 5}" y="${1 + r * 5}" width="4" height="4" rx="1.1" fill="${p.levels[lvl - 1] ?? p.accent}"/>`),
    )
    .join('')
  return `<svg ${NS} width="16" height="16" viewBox="0 0 16 16"><g opacity="${isFaded ? 0.45 : 1}">${cells}</g></svg>`
}

function flameSvg(isLit: boolean, color: string, dim: string, core: string): string {
  const body = isLit ? color : dim
  return `<svg ${NS} width="16" height="16" viewBox="0 0 16 16"><path d="M8 .8C8.7 3.2 12.2 5 12.2 9.6A4.2 4.2 0 0 1 3.8 9.6C3.8 7.7 4.6 6.4 5.6 5.4C5.7 6.6 6.2 7.3 6.9 7.6C6.6 5 7 2.8 8 .8Z" fill="${body}"/><path d="M8 8.6C9.3 9.8 10 10.7 10 11.8A2 2 0 0 1 6 11.8C6 10.7 6.7 9.8 8 8.6Z" fill="${core}" opacity="${isLit ? 0.85 : 0.4}"/></svg>`
}

function refreshSvg(color: string, isSpinning: boolean): string {
  const css = isSpinning
    ? '<style>.r{transform-origin:7px 7px;animation:r .9s linear infinite}@keyframes r{to{transform:rotate(360deg)}}</style>'
    : ''
  return `<svg ${NS} width="14" height="14" viewBox="0 0 14 14">${css}<g class="r" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M11.9 7.2A4.9 4.9 0 1 1 10.4 3.4"/><path d="M11.2 1.6V4.3H8.5"/></g></svg>`
}

/** A cog of seven teeth, drawn, so it is the same in every font. */
function cogSvg(color: string): string {
  const teeth = 7
  const step = (2 * Math.PI) / teeth
  const pt = (a: number, r: number) => `${(7 + r * Math.cos(a)).toFixed(2)},${(7 + r * Math.sin(a)).toFixed(2)}`
  const pts: string[] = []
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step - Math.PI / 2
    pts.push(pt(a - step * 0.36, 4.7), pt(a - step * 0.18, 6.2), pt(a + step * 0.18, 6.2), pt(a + step * 0.36, 4.7))
  }
  return `<svg ${NS} width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.3" stroke-linejoin="round"><path d="M${pts.join('L')}Z"/><circle cx="7" cy="7" r="1.9"/></g></svg>`
}

/** Four bars: the details. */
function chartIconSvg(color: string, isOpen: boolean): string {
  const fill = isOpen ? color : 'none'
  return `<svg ${NS} width="14" height="14" viewBox="0 0 14 14"><g fill="${fill}" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"><rect x="1.6" y="7.4" width="2.4" height="5" rx=".6"/><rect x="5.8" y="3.4" width="2.4" height="9" rx=".6"/><rect x="10" y="5.6" width="2.4" height="6.8" rx=".6"/></g></svg>`
}

function switchSvg(isOn: boolean, p: Palette): string {
  const track = isOn ? p.accent : p.trackOff
  const knob = isOn ? '#ffffff' : p.knobOff
  return `<svg ${NS} width="26" height="15" viewBox="0 0 26 15"><rect x=".5" y=".5" width="25" height="14" rx="7" fill="${track}" stroke="${isOn ? p.accent : p.edge}"/><circle cx="${isOn ? 18.5 : 7.5}" cy="7.5" r="5" fill="${knob}"/></svg>`
}

function swatchSvg(color: string, isPicked: boolean, ring: string): string {
  const outer = isPicked ? `<circle cx="9" cy="9" r="8" fill="none" stroke="${ring}" stroke-width="1.5"/>` : ''
  return `<svg ${NS} width="18" height="18" viewBox="0 0 18 18">${outer}<circle cx="9" cy="9" r="5.6" fill="${color}"/></svg>`
}

function dotsSvg(color: string): string {
  const dot = (cx: number, delay: number) =>
    `<circle cx="${cx}" cy="5" r="2" fill="${color}" style="animation:b 1.2s ${delay}s ease-in-out infinite"/>`
  return `<svg ${NS} width="22" height="10" viewBox="0 0 22 10"><style>@keyframes b{0%,100%{opacity:.25}50%{opacity:1}}</style>${dot(4, 0)}${dot(11, 0.18)}${dot(18, 0.36)}</svg>`
}

type IconKind = 'model' | 'recap' | 'bar' | 'accent' | 'appearance' | 'size' | 'range'

function iconSvg(kind: IconKind, color: string): string {
  const shapes: Record<IconKind, string> = {
    model: '<path d="M7 1.6 8.3 5.7 12.4 7 8.3 8.3 7 12.4 5.7 8.3 1.6 7 5.7 5.7Z"/>',
    recap: '<path d="M2.2 3.6H11.8M2.2 7H11.8M2.2 10.4H8"/>',
    bar: '<rect x="1.8" y="3" width="10.4" height="4.4" rx="1.6"/><path d="M1.8 10.6H12.2"/>',
    accent: '<path d="M7 1.8C9.4 4.6 10.8 6.6 10.8 8.4A3.8 3.8 0 0 1 3.2 8.4C3.2 6.6 4.6 4.6 7 1.8Z"/>',
    appearance: `<circle cx="7" cy="7" r="5"/><path d="M7 2V12A5 5 0 0 0 7 2Z" fill="${color}"/>`,
    size: '<path d="M2 4.4H12M2 9.6H8.4"/>',
    range: '<path d="M3 11.6V7.4M7 11.6V3M11 11.6V5.6"/>',
  }
  return `<svg ${NS} width="14" height="14" viewBox="0 0 14 14"><g fill="none" stroke="${color}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${shapes[kind]}</g></svg>`
}

/** The bar's little chart: one bar a day, the peak and today in full colour. */
function sparkSvg(values: number[], p: Palette, width: number, height: number): string {
  const n = Math.max(1, values.length)
  const gap = n > 20 ? 1 : 2
  const bw = Math.max(1, (width - gap * (n - 1)) / n)
  const max = Math.max(1, ...values)
  const peak = values.indexOf(max)
  const bars = values
    .map((v, i) => {
      const x = (i * (bw + gap)).toFixed(2)
      if (v <= 0) return `<rect x="${x}" y="${height - 2}" width="${bw.toFixed(2)}" height="2" rx="1" fill="${p.empty}"/>`
      const h = Math.max(2.5, (v / max) * height)
      const isLoud = i === peak || i === n - 1
      return `<rect x="${x}" y="${(height - h).toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(1.5, bw / 2).toFixed(2)}" fill="${isLoud ? p.accent : (p.levels[1] ?? p.accent)}"/>`
    })
    .join('')
  return `<svg ${NS} width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bars}</svg>`
}

function hbarSvg(frac: number, color: string, track: string, width: number, height = 8): string {
  const f = Math.max(0, Math.min(1, frac))
  const w = f <= 0 ? 0 : Math.max(height, f * width)
  const r = height / 2
  const bar = w > 0 ? `<rect width="${w.toFixed(2)}" height="${height}" rx="${r}" fill="${color}"/>` : ''
  return `<svg ${NS} width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" rx="${r}" fill="${track}"/>${bar}</svg>`
}

const quantile = (sorted: number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0

/** Busy-ness from 0 (none) to 4, by quartiles of the active days. */
function levelsOf(days: TallyDay[]): (tokens: number) => number {
  const active = days.filter(d => d.tokens > 0).map(d => d.tokens).sort((a, b) => a - b)
  const q = [0.25, 0.5, 0.75].map(x => quantile(active, x))
  return v => (v <= 0 ? 0 : v <= (q[0] ?? 0) ? 1 : v <= (q[1] ?? 0) ? 2 : v <= (q[2] ?? 0) ? 3 : 4)
}

/** The activity calendar: weeks as columns, Sunday on top, months along the top, a legend under it. */
function calendarSvg(days: TallyDay[], weeks: number, p: Palette): { svg: string; width: number; height: number } {
  const cell = 11
  const gap = 3
  const left = 26
  const top = 16
  const legend = 20
  const width = left + weeks * (cell + gap) - gap + 2
  const height = top + 7 * (cell + gap) - gap + legend
  const lastDay = days[days.length - 1]
  if (lastDay === undefined) return { svg: `<svg ${NS} width="${width}" height="${height}"/>`, width, height }
  const last = toDate(lastDay.date)
  const end = new Date(last.getTime() + (6 - last.getUTCDay()) * DAY_MS)
  const start = new Date(end.getTime() - (weeks * 7 - 1) * DAY_MS)
  const firstData = days[0]?.date ?? lastDay.date
  const byDate = new Map(days.map(d => [d.date, d.tokens]))
  const level = levelsOf(days)
  const parts: string[] = []
  let shownMonth = -1
  for (let w = 0; w < weeks; w += 1) {
    const x = left + w * (cell + gap)
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(start.getTime() + (w * 7 + i) * DAY_MS)
      const key = iso(d)
      if (key > lastDay.date) continue
      const y = top + i * (cell + gap)
      const tokens = byDate.get(key)
      const lvl = tokens === undefined ? 0 : level(tokens)
      const fill = lvl === 0 ? p.empty : (p.levels[lvl - 1] ?? p.accent)
      const opacity = key < firstData ? 0.45 : 1
      const ring = key === lastDay.date ? ` stroke="${p.accent}" stroke-width="1.2"` : ''
      parts.push(`<rect class="c" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.6" fill="${fill}" opacity="${opacity}"${ring}><title>${dayLabel(key)}: ${short(tokens ?? 0)} tokens</title></rect>`)
      if (i === 0 && d.getUTCDate() <= 7 && d.getUTCMonth() !== shownMonth && w < weeks - 1) {
        shownMonth = d.getUTCMonth()
        parts.push(`<text x="${x}" y="${top - 5}" ${FONT} font-size="9.5" fill="${p.dim}">${MONTHS[shownMonth]}</text>`)
      }
    }
  }
  for (const [i, name] of [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']] as const) {
    parts.push(`<text x="0" y="${top + i * (cell + gap) + cell - 2}" ${FONT} font-size="9" fill="${p.dim}">${name}</text>`)
  }
  const ly = height - 11
  const lx = Math.max(left, width - (5 * (cell + gap) + 54))
  parts.push(`<text x="${lx}" y="${ly + 9}" ${FONT} font-size="9" fill="${p.dim}">Less</text>`)
  ;[p.empty, ...p.levels].forEach((c, i) =>
    parts.push(`<rect x="${lx + 24 + i * (cell + gap)}" y="${ly}" width="${cell}" height="${cell}" rx="2.6" fill="${c}"/>`),
  )
  parts.push(`<text x="${lx + 24 + 5 * (cell + gap) + 2}" y="${ly + 9}" ${FONT} font-size="9" fill="${p.dim}">More</text>`)
  const hover = `<style>.c:hover{stroke:${p.accent};stroke-width:1.6;opacity:1}</style>`
  return { svg: `<svg ${NS} width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${hover}${parts.join('')}</svg>`, width, height }
}

/** Tokens per day: a column a day, a dashed guide at the average of active days, the peak named, dates under it. */
function dailySvg(days: TallyDay[], p: Palette, width: number, height: number): string {
  const n = Math.max(1, days.length)
  const bottom = 16
  const topPad = 14
  const plotH = height - bottom - topPad
  const gap = n > 45 ? 1 : 2
  const bw = Math.max(1.5, (width - gap * (n - 1)) / n)
  const max = Math.max(1, ...days.map(d => d.tokens))
  const active = days.filter(d => d.tokens > 0)
  const avg = active.length ? active.reduce((a, d) => a + d.tokens, 0) / active.length : 0
  let peak = 0
  days.forEach((d, i) => {
    if (d.tokens > (days[peak]?.tokens ?? 0)) peak = i
  })
  const base = topPad + plotH
  const parts: string[] = [`<line x1="0" x2="${width}" y1="${base + 0.5}" y2="${base + 0.5}" stroke="${p.edge}"/>`]
  days.forEach((d, i) => {
    const x = i * (bw + gap)
    if (d.tokens <= 0) {
      parts.push(`<rect x="${x.toFixed(2)}" y="${base - 2}" width="${bw.toFixed(2)}" height="2" rx="1" fill="${p.empty}"/>`)
      return
    }
    const h = Math.max(3, (d.tokens / max) * plotH)
    const fill = i === peak ? p.accent : (p.levels[2] ?? p.accent)
    parts.push(`<rect x="${x.toFixed(2)}" y="${(base - h).toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(2, bw / 2).toFixed(2)}" fill="${fill}"><title>${dayLabel(d.date)}: ${short(d.tokens)} tokens</title></rect>`)
  })
  if (avg > 0) {
    const ay = (base - (avg / max) * plotH).toFixed(1)
    parts.push(`<line x1="0" x2="${width}" y1="${ay}" y2="${ay}" stroke="${p.dim}" stroke-opacity=".6" stroke-dasharray="3 3"/>`)
  }
  const peakDay = days[peak]
  if (peakDay && peakDay.tokens > 0) {
    const px = Math.min(width - 34, Math.max(0, peak * (bw + gap) + bw / 2 - 14))
    parts.push(`<text x="${px.toFixed(1)}" y="10" ${FONT} font-size="9.5" font-weight="600" fill="${p.accent}">${short(peakDay.tokens)}</text>`)
  }
  const dateAt = (i: number, anchor: 'start' | 'middle' | 'end') => {
    const d = days[i]
    if (!d) return ''
    const x = anchor === 'start' ? 0 : anchor === 'end' ? width : i * (bw + gap) + bw / 2
    return `<text x="${x.toFixed(1)}" y="${height - 3}" text-anchor="${anchor}" ${FONT} font-size="9.5" fill="${p.dim}">${dayLabel(d.date)}</text>`
  }
  parts.push(dateAt(0, 'start'), n > 10 ? dateAt(Math.floor((n - 1) / 2), 'middle') : '', dateAt(n - 1, 'end'))
  // One invisible full-height strip per day, drawn last, so a short or empty day is as easy to hover as the peak.
  days.forEach((d, i) => {
    parts.push(`<rect class="h" x="${(i * (bw + gap)).toFixed(2)}" y="${topPad}" width="${(bw + gap).toFixed(2)}" height="${plotH}" fill="${p.accent}" fill-opacity="0"><title>${dayLabel(d.date)}: ${short(d.tokens)} tokens</title></rect>`)
  })
  return `<svg ${NS} width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>.h:hover{fill-opacity:.2}</style>${parts.join('')}</svg>`
}

const seriesColor = (p: Palette, i: number): string =>
  i === 0 ? p.accent : (['#e3a75a', '#9d8fd6', '#6cc08a', '#8a94a3', '#d97a7a'][(i - 1) % 5] ?? p.dim)

// ---------- the terminal's text versions ----------

const SPARK = '▁▂▃▄▅▆▇█'
const sparkline = (days: TallyDay[]): string => {
  const max = Math.max(1, ...days.map(d => d.tokens))
  return days
    .map(d =>
      d.tokens <= 0 ? '·' : (SPARK[Math.min(7, Math.max(0, Math.ceil((d.tokens / max) * 8) - 1))] ?? '▁'),
    )
    .join('')
}

const topRows = (rows: TallyRow[], keep: number): TallyRow[] => {
  if (rows.length <= keep) return rows
  const head = rows.slice(0, keep)
  const rest = rows.slice(keep)
  const sum = (f: (r: TallyRow) => number): number => rest.reduce((a, r) => a + f(r), 0)
  return [
    ...head,
    {
      name: `${rest.length} others`,
      tokens: sum(r => r.tokens),
      replies: sum(r => r.replies),
      output: sum(r => r.output),
      cost_usd: sum(r => r.cost_usd),
      co2_kg: sum(r => r.co2_kg),
      water_l: sum(r => r.water_l),
    },
  ]
}

// ---------- the update ----------

const PYTHONS: string[][] = [['python3'], ['python'], ['py', '-3']]

const recapPrompt = (st: TallyStats): string => {
  const s = st.summary
  const last7 = st.days.slice(-7)
  const top = st.models[0]
  const total = st.models.reduce((a, m) => a + m.tokens, 0) || 1
  return [
    "Write a two-sentence recap of someone's Claude Code usage for a small dashboard.",
    'Plain words, no markdown, no greeting, no advice. Use only these facts.',
    `Total ${short(s.tokens)} tokens over ${s.active_days} active days since ${s.first_day}; ${pct(s.cache_read / Math.max(1, s.tokens))} were cache reads.`,
    `Estimated API cost ${usd(s.cost_usd)} at list prices, ${usd(s.cost_usd / Math.max(1, s.active_days))} per active day.`,
    `${s.messages} messages sent. Streak ${s.current_streak} days, longest ${s.longest_streak}.`,
    `Tokens in the last 7 days: ${last7.map(d => short(d.tokens)).join(', ')}.`,
    top ? `Top model: ${top.name}, ${pct(top.tokens / total)} of tokens.` : '',
  ].join('\n')
}

const refresh = async ($: EngineInterface): Promise<void> => {
  const cfg = await read($, settings)
  await update($, ui, u => ({ ...u, isBusy: true, error: '' }))
  try {
    const env = await $.process.hookEnv()
    const out = `${env.CLAUDE_PLUGIN_DATA}/stats.json`
    const script = `${$.plugin.root}/scripts/aggregate.py`
    let failure = 'Python 3 was not found. Install it from python.org and press Update again.'
    let isDone = false
    for (const py of PYTHONS) {
      let run
      try {
        run = await $.process.run([...py, script, out], {
          timeoutMs: 180000,
          env: { PYTHONIOENCODING: 'utf-8' },
        })
      } catch {
        continue
      }
      if (run.exitCode === 0 && run.stdout.startsWith('ok')) {
        isDone = true
        break
      }
      if (/Traceback|Error/.test(run.stderr)) {
        failure = `The log reader failed: ${run.stderr.trim().split('\n').slice(-1)[0]}`
        break
      }
    }
    if (!isDone) {
      await update($, ui, u => ({ ...u, isBusy: false, error: failure }))
      return
    }
    const data = JSON.parse(await $.fs.read(out)) as TallyStats
    await update($, stats, () => data)
    await $.store.set('stats', data)
    await update($, ui, u => ({ ...u, recap: '', recapBy: '' }))

    if (cfg.recap) {
      const r = await $.model.complete({
        model: cfg.model,
        prompt: recapPrompt(data),
        maxTokens: 160,
      })
      if (r.isAnswered) {
        const by = cfg.model === 'sonnet' ? 'Sonnet' : 'Haiku'
        await update($, ui, u => ({ ...u, recap: r.text.trim(), recapBy: by }))
      }
    }
    await update($, ui, u => ({ ...u, isBusy: false }))
    $.ui.toast('Usage updated')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await update($, ui, u => ({ ...u, isBusy: false, error: `Update failed: ${msg}` }))
  }
}

let versionRead: string | undefined
/** This copy's version, from its own plugin.json; '' when it cannot be read. */
const ownVersion = async ($: EngineInterface): Promise<string> => {
  if (versionRead === undefined) {
    try {
      const m = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: unknown }
      versionRead = typeof m.version === 'string' ? m.version : ''
    } catch {
      versionRead = ''
    }
  }
  return versionRead
}

/**
 * Updates the installed copy of tokentally from its GitHub marketplace, through the claude CLI.
 * Resolves a sentence for the person; the new version loads when a session starts.
 */
const checkForUpdates = async ($: EngineInterface): Promise<string> => {
  const run = async (args: string[]) => {
    let last: unknown
    for (const exe of ['claude', 'claude.exe']) {
      try {
        return await $.process.run([exe, ...args], { timeoutMs: 180000 })
      } catch (err) {
        last = err
      }
    }
    throw last instanceof Error ? last : new Error('the claude command was not found')
  }
  try {
    const market = await run(['plugin', 'marketplace', 'update', 'tokentally'])
    if (market.exitCode !== 0) {
      return `Could not reach the tokentally marketplace: ${(market.stderr || market.stdout).trim().split('\n').slice(-1)[0]}`
    }
    const plug = await run(['plugin', 'update', 'tokentally@tokentally'])
    const said = `${plug.stdout}\n${plug.stderr}`
    const moved = /from\s+(\S+)\s+to\s+(\S+)/.exec(said)
    if (moved) return `tokentally updated from ${moved[1]} to ${moved[2]}. Start a new session to use it.`
    if (plug.exitCode === 0) return 'tokentally is up to date.'
    if (/not installed|not found/i.test(said)) {
      return 'This copy of tokentally is not installed from the marketplace, so there is nothing to update.'
    }
    return `The update failed: ${said.trim().split('\n').slice(-1)[0]}`
  } catch (err) {
    return `The update failed: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Reloads this session's mods, which picks up an installed update. Resolves what to tell the person, or '' once it has run. */
const relaunch = async ($: EngineInterface): Promise<string> => {
  const byHand = 'This session cannot reload mods itself. Start a new session to relaunch tokentally.'
  try {
    const commands = await $.command.list()
    if (!commands.some(c => c.name === 'reload-plugins')) return byHand
    await $.command.run({ command: 'reload-plugins' })
    return ''
  } catch (err) {
    return `${byHand} (${err instanceof Error ? err.message : String(err)})`
  }
}

async function save($: EngineInterface, next: TallySettings): Promise<void> {
  await update($, settings, () => next)
  await $.store.set('settings', next)
}

// ---------- the views both places share ----------

type Site = RenderInput<'Pane'> | RenderInput<'AbovePrompt'>

/** Text colour props: the palette's colour, or Claude Code's own where the palette has none. */
const ink = (p: Palette) => (p.text !== undefined ? { color: p.text } : {})
const faint = (p: Palette) => (p.text !== undefined ? { color: p.dim } : { dimColor: true as const })

/** Settings: icon rows with switches, swatches and pickers. `k` keeps the bar's keys apart from the panel's. */
async function settingsView($: EngineInterface, e: Site, k: string) {
  const els = $.ui.resolve(e)
  const { Box, Text, Button, Select } = els
  const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
  const cfg = await read($, settings)
  const p = paletteFor(cfg, k === '' ? 'pane' : 'band')
  const compact = cfg.density === 'compact'
  const set = (patch: Partial<TallySettings>) => save($, { ...cfg, ...patch })

  const overlay = (key: string, cells: number, onPress: () => unknown) => (
    <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
      <Button key={key} plain label={' '.repeat(cells)} onPress={onPress} />
    </Box>
  )

  const version = await ownVersion($)
  const titleRow = (
    <Box key={`${k}settings-title`} flexDirection="row" alignItems="center" justifyContent="space-between" paddingX={1}>
      <Box flexDirection="row" gap={1}>
        <Text bold {...ink(p)}>tokentally</Text>
        {version !== '' ? <Text {...faint(p)}>{`v${version}`}</Text> : null}
        <Text {...ink(p)}>Settings</Text>
      </Box>
      <Button key={`${k}check-updates`} plain label="Check for updates"
        onPress={async () => {
          $.ui.toast('Checking for tokentally updates…')
          $.ui.toast(await checkForUpdates($))
        }} />
      <Button key={`${k}relaunch`} plain label="Relaunch mod"
        onPress={async () => {
          const said = await relaunch($)
          if (said !== '') $.ui.toast(said)
        }} />
    </Box>
  )

  const heading = (title: string, hint?: string) => (
    <Box flexDirection="column" marginTop={compact ? 0 : 1}>
      <Text bold color={p.accent}>{title.toUpperCase()}</Text>
      {hint !== undefined && !compact && <Text {...faint(p)}>{hint}</Text>}
    </Box>
  )

  const row = (key: string, icon: IconKind, label: string, control: unknown) => (
    <Box key={`${k}row-${key}`} flexDirection="row" paddingX={1}
      hover={{ scope: `${k}row-${key}`, backgroundColor: p.hover }}>
      {Svg ? (
        <Box flexShrink={0} marginRight={1} alignItems="center">
          <Svg source={iconSvg(icon, p.dim)} alt="" width={14} height={14} />
        </Box>
      ) : null}
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text {...ink(p)} wrap="truncate">{label}</Text>
      </Box>
      <Box flexShrink={0} flexDirection="row" alignItems="center">{control as never}</Box>
    </Box>
  )

  const toggle = (key: string, isOn: boolean, onPress: () => unknown) =>
    Svg ? (
      <Box position="relative" flexDirection="row" alignItems="center" paddingX={1}>
        <Svg source={switchSvg(isOn, p)} alt={isOn ? 'On' : 'Off'} width={26} height={15} />
        {overlay(key, 5, onPress)}
      </Box>
    ) : (
      <Button key={key} label={isOn ? 'On' : 'Off'} variant={isOn ? 'primary' : undefined} onPress={onPress} />
    )

  const accents = Svg ? (
    <Box flexDirection="row" gap={1}>
      {(Object.keys(ACCENTS) as TallySettings['accent'][]).map(name => (
        <Box key={`${k}sw-${name}`} position="relative" alignItems="center" justifyContent="center" paddingX={1}
          hover={{ scope: `${k}sw-${name}`, backgroundColor: p.hover }}>
          <Svg source={swatchSvg(ACCENTS[name], cfg.accent === name, p.text ?? p.dim)} alt={ACCENT_NAMES[name]} width={18} height={18} />
          {overlay(`${k}accent-${name}`, 3, () => set({ accent: name }))}
        </Box>
      ))}
      <Text {...faint(p)}>{ACCENT_NAMES[cfg.accent]}</Text>
    </Box>
  ) : (
    <Select
      key={`${k}accent`}
      value={cfg.accent}
      options={(Object.keys(ACCENTS) as TallySettings['accent'][]).map(v => ({ value: v, label: ACCENT_NAMES[v] }))}
      onSelect={v => set({ accent: v as TallySettings['accent'] })}
    />
  )

  const chips = (
    <Box flexDirection="row" flexWrap="wrap" gap={1} paddingX={1}>
      {STAT_LABELS.map(([key, label]) => {
        const isOn = cfg.show[key]
        const flip = () => save($, { ...cfg, show: { ...cfg.show, [key]: !isOn } })
        if (!Svg) {
          return <Button key={`${k}show-${key}`} label={`${isOn ? '●' : '○'} ${label}`} onPress={flip} />
        }
        return (
          <Box key={`${k}chip-${key}`} position="relative" flexDirection="row" paddingX={1}
            backgroundColor={isOn ? p.chip : undefined}
            hover={{ scope: `${k}chip-${key}`, backgroundColor: isOn ? p.accent : p.hover }}>
            <Text color={isOn ? p.chipText : p.dim}>{`${isOn ? '✓' : '+'} ${label}`}</Text>
            {overlay(`${k}show-${key}`, label.length + 2, flip)}
          </Box>
        )
      })}
    </Box>
  )

  return (
    <Box key={`${k}settings`} flexDirection="column">
      {titleRow}
      {heading('Update', 'Reading your logs runs on this computer and uses no tokens. A model only writes the short recap.')}
      {row('model', 'model', 'Recap written by',
        <Select
          key={`${k}model`}
          value={cfg.model}
          options={[
            { value: 'haiku', label: 'Haiku 5.5 · cheapest' },
            { value: 'sonnet', label: 'Sonnet 5.5' },
          ]}
          onSelect={v => set({ model: v as TallySettings['model'] })}
        />)}
      {row('recap', 'recap', 'Write a recap after each update', toggle(`${k}recap`, cfg.recap, () => set({ recap: !cfg.recap })))}
      {row('band', 'bar', 'Show the bar above the prompt', toggle(`${k}band`, cfg.band, () => set({ band: !cfg.band })))}
      {row('dayLine', 'range', 'Bar counts',
        <Select
          key={`${k}dayLine`}
          value={cfg.dayLine ?? 'today'}
          options={[
            { value: 'today', label: 'Today' },
            { value: '24h', label: 'Last 24hrs' },
          ]}
          onSelect={v => set({ dayLine: v as TallySettings['dayLine'] })}
        />)}
      {row('totalRange', 'range', 'Totals cover',
        <Select
          key={`${k}totalRange`}
          value={cfg.totalRange ?? 'all'}
          options={[
            { value: 'all', label: 'All time' },
            { value: '365', label: 'Last 365 days' },
            { value: '90', label: 'Last 90 days' },
            { value: '30', label: 'Last 30 days' },
            { value: '7', label: 'Last 7 days' },
          ]}
          onSelect={v => set({ totalRange: v as TallySettings['totalRange'] })}
        />)}
      {heading('Look')}
      {row('accent', 'accent', 'Accent', accents)}
      {row('appearance', 'appearance', 'Background',
        <Select
          key={`${k}appearance`}
          value={cfg.appearance}
          options={[
            { value: 'auto', label: 'Match Claude Code' },
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
          ]}
          onSelect={v => set({ appearance: v as TallySettings['appearance'] })}
        />)}
      {row('density', 'size', 'Spacing',
        <Select
          key={`${k}density`}
          value={cfg.density}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
          onSelect={v => set({ density: v as TallySettings['density'] })}
        />)}
      {row('chartDays', 'range', 'Chart shows',
        <Select
          key={`${k}chartDays`}
          value={cfg.chartDays}
          options={[
            { value: '14', label: 'Last 14 days' },
            { value: '30', label: 'Last 30 days' },
            { value: '60', label: 'Last 60 days' },
            { value: '90', label: 'Last 90 days' },
          ]}
          onSelect={v => set({ chartDays: v as TallySettings['chartDays'] })}
        />)}
      {heading('Stats shown', 'Press one to show or hide it.')}
      {chips}
      <Box marginTop={compact ? 0 : 1} paddingX={1}>
        <Button key={`${k}reset`} plain dimColor label="Reset to defaults" onPress={() => save($, DEFAULTS)} />
      </Box>
    </Box>
  )
}

/** The numbers: recap, tiles, calendar, tokens per day, by model and by project. */
async function detailsView($: EngineInterface, e: Site, k: string, columns: number, isBrief: boolean) {
  const els = $.ui.resolve(e)
  const { Box, Text } = els
  const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
  const cfg = await read($, settings)
  const u = await read($, ui)
  const st = await read($, stats)
  const now = await $.clock.now()
  const p = paletteFor(cfg, k === '' ? 'pane' : 'band')
  const compact = cfg.density === 'compact'
  const cols = Math.max(30, columns)
  const px = Math.round((cols - 4) * CELL_PX)

  if (st === null) {
    return (
      <Box key={`${k}empty`} flexDirection="column" paddingX={1}>
        <Text {...ink(p)}>No usage has been read yet.</Text>
        <Text {...faint(p)}>Press Update to read your Claude Code logs. It stays on this computer.</Text>
      </Box>
    )
  }

  const s = st.summary
  const t = totalsOf(st, cfg.totalRange)
  const tiles: [TallyStatKey, string, string, string][] = [
    ['tokens', 'Total tokens', short(t.tokens), t.cacheShare !== null ? `${pct(t.cacheShare)} cache reads` : `last ${cfg.totalRange} days`],
    ['cost', 'Est. API cost', usd(t.cost_usd), `${usd(t.cost_usd / Math.max(1, t.active_days))} per active day`],
    ['carbon', 'Carbon (rough)', `${co2(t.co2_kg)} CO₂e`, `${co2(t.co2_kg_low)} to ${co2(t.co2_kg_high)}`],
    ['water', 'Water (rough)', water(t.water_l), `${water(t.water_l_low)} to ${water(t.water_l_high)}`],
    ['messages', 'Messages', commas(t.messages), `${commas(t.replies)} replies`],
    ['active', 'Active days', String(t.active_days), `of ${t.span_days} days`],
    ['streak', 'Streak', `${s.current_streak} days`, `longest ${s.longest_streak}`],
  ]
  const shownTiles = tiles.filter(([key]) => cfg.show[key])
  const tileW = compact ? 17 : 21

  const card = (key: string, title: string, body: unknown, hint?: string) => (
    <Box key={`${k}card-${key}`} flexDirection="column" marginTop={compact ? 0 : 1}
      borderStyle="round" borderColor={p.edge} backgroundColor={p.head} paddingX={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold {...ink(p)}>{title}</Text>
        {hint !== undefined && !compact ? <Text {...faint(p)} wrap="truncate">{hint}</Text> : null}
      </Box>
      {body as never}
    </Box>
  )

  const calendar = () => {
    if (!Svg) {
      return <Text color={p.accent}>{sparkline(st.days.slice(-Math.min(cols - 6, 84)))}</Text>
    }
    const weeks = Math.max(8, Math.min(isBrief ? 26 : 53, Math.floor((px - 34) / 14)))
    const cal = calendarSvg(st.days, weeks, p)
    return (
      <Box marginTop={1}>
        <Svg isInteractive source={cal.svg} alt={`Activity calendar, the last ${weeks} weeks`} width={cal.width} height={cal.height} />
      </Box>
    )
  }

  const perDay = () => {
    const tail = st.days.slice(-Number(cfg.chartDays))
    const first = tail[0]
    const lastOne = tail[tail.length - 1]
    if (first === undefined || lastOne === undefined) return <Text {...faint(p)}>No days yet.</Text>
    const peak = tail.reduce((a, d) => (d.tokens > a.tokens ? d : a), first)
    const activeTail = tail.filter(d => d.tokens > 0)
    const avg = activeTail.length ? activeTail.reduce((a, d) => a + d.tokens, 0) / activeTail.length : 0
    const caption = `Peak ${short(peak.tokens)} on ${DOW[toDate(peak.date).getUTCDay()] ?? ''}, ${dayLabel(peak.date)} · average ${short(avg)} per active day`
    const w = Math.min(px - 8, 760)
    return (
      <Box flexDirection="column">
        {Svg ? (
          <Box marginTop={1}>
            <Svg isInteractive source={dailySvg(tail, p, w, isBrief ? 76 : 104)} alt={`Tokens per day, the last ${tail.length} days`} width={w} height={isBrief ? 76 : 104} />
          </Box>
        ) : (
          <Text color={p.accent}>{sparkline(tail.slice(-(cols - 6)))}</Text>
        )}
        <Text {...faint(p)}>{caption}</Text>
      </Box>
    )
  }

  const rowsView = (kind: string, rows: TallyRow[], isColored: boolean) => {
    const max = Math.max(1, ...rows.map(r => r.tokens))
    const total = Math.max(1, rows.reduce((a, r) => a + r.tokens, 0))
    const nameW = Math.min(22, Math.max(12, Math.floor(cols * 0.26)))
    const barCells = Math.max(8, Math.min(28, cols - nameW - 30))
    const showFoot = !compact && !isBrief && (cfg.show.carbon || cfg.show.water)
    return (
      <Box flexDirection="column" marginTop={1}>
        {rows.map((r, i) => {
          const color = isColored ? seriesColor(p, i) : p.accent
          const foot = [cfg.show.carbon ? `~${co2(r.co2_kg)} CO₂e` : '', cfg.show.water ? `~${water(r.water_l)} water` : '']
            .filter(Boolean)
            .join(' · ')
          return (
            <Box key={`${k}${kind}-${i}`} flexDirection="column" hover={{ scope: `${k}${kind}-${i}`, backgroundColor: p.hover }}>
              <Box flexDirection="row">
                <Box width={nameW} flexShrink={0}>
                  <Text {...ink(p)} wrap="truncate">{clip(r.name, nameW - 1)}</Text>
                </Box>
                {Svg ? (
                  <Box flexShrink={0} marginRight={1} alignItems="center">
                    <Svg source={hbarSvg(r.tokens / max, color, p.empty, Math.round(barCells * CELL_PX))} alt={`${pct(r.tokens / total)} of tokens`}
                      width={Math.round(barCells * CELL_PX)} height={8} />
                  </Box>
                ) : (
                  <Text color={color}>{`${'█'.repeat(Math.max(1, Math.round((r.tokens / max) * barCells)))} `}</Text>
                )}
                <Text bold {...ink(p)}>{short(r.tokens).padStart(6)}</Text>
                <Text {...faint(p)}>{`  ${pct(r.tokens / total).padStart(6)}`}</Text>
                {cfg.show.cost ? <Text {...faint(p)}>{`  ${usd(r.cost_usd)}`}</Text> : null}
              </Box>
              {showFoot && foot !== '' ? <Text {...faint(p)}>{`${' '.repeat(nameW)}${foot}`}</Text> : null}
            </Box>
          )
        })}
      </Box>
    )
  }

  const stamp = st.generated.replace('T', ' ').slice(0, 16)
  const ageMs = now - Date.parse(st.generated)

  return (
    <Box key={`${k}details`} flexDirection="column">
      {u.recap !== '' ? (
        <Box key={`${k}recap`} flexDirection="row" marginTop={compact ? 0 : 1} paddingX={1}
          borderStyle="round" borderColor={p.accent} backgroundColor={p.head}>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text {...ink(p)}>{u.recap}</Text>
            <Text {...faint(p)}>Recap by {u.recapBy}</Text>
          </Box>
        </Box>
      ) : null}
      {shownTiles.length > 0 ? (
        <Box key={`${k}tiles`} flexDirection="row" flexWrap="wrap" marginTop={compact ? 0 : 1}>
          {shownTiles.map(([key, label, big, sub]) => (
            <Box key={`${k}tile-${key}`} flexDirection="column" borderStyle="round" borderColor={p.edge}
              backgroundColor={p.head} paddingX={1} marginRight={1} width={tileW}
              hover={{ scope: `${k}tile-${key}`, borderColor: p.accent }}>
              <Text {...faint(p)} wrap="truncate">{label}</Text>
              <Text bold color={key === 'tokens' ? p.accent : p.text}>{big}</Text>
              {!compact ? <Text {...faint(p)} wrap="truncate">{sub}</Text> : null}
            </Box>
          ))}
        </Box>
      ) : null}
      {cfg.show.calendar ? card('calendar', 'Activity', calendar(), 'darker means more tokens') : null}
      {cfg.show.perday ? card('perday', 'Tokens per day', perDay(), `last ${cfg.chartDays} days`) : null}
      {cfg.show.models
        ? card('models', 'By model', rowsView('m', isBrief ? st.models.slice(0, 5) : st.models, true), `subagents ran ${short(s.subagent_tokens)}`)
        : null}
      {cfg.show.projects
        ? card('projects', 'By project', rowsView('p', topRows(st.projects, isBrief ? 5 : 8), false), 'by session folder')
        : null}
      <Box marginTop={compact ? 0 : 1} paddingX={1}>
        <Text {...faint(p)} wrap="truncate">
          {`Updated ${stamp} (${ago(ageMs)})${ageMs > 2 * DAY_MS ? ', press Update' : ''} · ${st.files_scanned} log files · cost, carbon and water are estimates`}
        </Text>
      </Box>
    </Box>
  )
}

// ---------- the bar above the prompt ----------

async function band($: EngineInterface, e: RenderInput<'AbovePrompt'>) {
  const els = $.ui.resolve(e)
  const { Box, Text, Button } = els
  const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
  const cfg = await read($, settings)
  const u = await read($, ui)
  const st = await read($, stats)
  const now = await $.clock.now()
  const p = paletteFor(cfg, 'band')
  const s = st?.summary
  const tot = st ? totalsOf(st, cfg.totalRange) : undefined
  const tokensWord = tot && tot.tag !== '' ? ` tokens (${tot.tag})` : ' tokens'
  const days = st?.days ?? []
  const todayRow = days[days.length - 1]
  const recent = days.slice(-14)
  const cols = e.props.bodyColumns

  const doUpdate = () => {
    if (!u.isBusy) void refresh($)
  }
  const openPanel = (which: 'details' | 'settings') =>
    update($, ui, x => ({ ...x, panel: x.panel === which ? ('none' as const) : which }))

  // The status line's parts, most wanted first. The terminal truncates exactly; the desktop draws a wider font, so
  // there the line keeps only the parts that fit whole, and none rather than half a word.
  const detailParts: string[] = u.isBusy
    ? ['Reading your Claude Code logs']
    : u.error !== ''
      ? [u.error]
      : st === null || s === undefined || tot === undefined
        ? ['No usage read yet', 'press the arrow to read your logs', 'nothing leaves this computer']
        : [
            cfg.dayLine === '24h'
              ? st.recent
                ? `last 24hrs ${short(st.recent.reduce((sum, [at, n]) => (at * 1000 > now - 86400000 ? sum + n : sum), 0))}`
                : 'press the arrow to count the last 24hrs'
              : todayRow && todayRow.date === s.today ? `today ${short(todayRow.tokens)}` : 'nothing yet today',
            `updated ${ago(now - Date.parse(st.generated))}`,
            cfg.show.carbon ? `${co2(tot.co2_kg)} CO₂e` : '',
            cfg.show.water ? `${water(tot.water_l)} water` : '',
          ].filter(Boolean)
  const detail = detailParts.join(' · ')
  // What the rest of the desktop bar takes, in cells, with a quarter more for the app's wider font.
  const used =
    4 + // border and padding
    3 + // mark
    (tot ? short(tot.tokens).length + tokensWord.length + (cfg.show.cost ? 5 + usd(tot.cost_usd).length : 0) : 10) +
    (s && recent.length > 1 ? 12 : 0) +
    (s && cfg.show.streak ? 6 + String(s.current_streak).length + 1 : 0) +
    2 + // the line's own margin
    14 + // the three icons
    (u.isBusy ? 4 : 0)
  const room = Math.floor(cols - used * 1.25)
  const fit = (parts: string[]): string => {
    let out = ''
    for (const part of parts) {
      const next = out === '' ? part : `${out} · ${part}`
      if (next.length > room) break
      out = next
    }
    return out
  }
  const fitted = fit(detailParts)
  // An error is shown even when it does not fit: half of it beats none.
  const detailDrawn = u.error !== '' && !u.isBusy ? detail : fitted

  const panel =
    u.panel === 'settings'
      ? await settingsView($, e, 'band-')
      : u.panel === 'details'
        ? await detailsView($, e, 'band-', cols - 2, true)
        : null

  const panelBox =
    panel !== null ? (
      <Box key="tally-panel" flexDirection="column" marginTop={1} paddingX={0}>
        {panel}
        <Box flexDirection="row" marginTop={1} gap={2}>
          <Button key="band-open" plain label="Open the full panel" onPress={() => $.ui.open({ id: PANE, title: 'tokentally' })} />
          <Button key="band-close" plain dimColor label="Close" onPress={() => update($, ui, x => ({ ...x, panel: 'none' as const }))} />
        </Box>
      </Box>
    ) : null

  // ----- terminal: words and plain buttons -----
  if (!Svg) {
    return (
      <Box key="tally" flexDirection="column" paddingX={1} backgroundColor={p.bg} borderStyle="round" borderColor={p.edge}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Text bold color={p.accent}>▦</Text>
          <Text bold color={p.text}>{tot ? `${short(tot.tokens)}${tokensWord}` : 'tokentally'}</Text>
          {tot && cfg.show.cost ? <Text color={p.dim}>{`· ${usd(tot.cost_usd)}`}</Text> : null}
          {s && cfg.show.streak ? <Text color={p.dim}>{`· ${s.current_streak}d streak`}</Text> : null}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text color={u.error !== '' ? '#e0894f' : p.dim} wrap="truncate">{detail}</Text>
          </Box>
          <Button key="band-update" label={u.isBusy ? 'Updating…' : 'Update'} onPress={doUpdate} />
          <Button key="band-details" variant={u.panel === 'details' ? 'primary' : undefined} label="Details" onPress={() => openPanel('details')} />
          <Button key="band-settings" variant={u.panel === 'settings' ? 'primary' : undefined} label="Settings" onPress={() => openPanel('settings')} />
        </Box>
        {panelBox}
      </Box>
    )
  }

  // ----- desktop: drawn -----
  const icon = (key: string, art: string, alt: string, isOn: boolean, onPress: () => unknown) => (
    <Box key={`${key}-icon`} position="relative" alignItems="center" justifyContent="center" paddingX={1}
      backgroundColor={isOn ? p.hover : undefined} hover={{ scope: key, backgroundColor: p.hover }}>
      <Svg source={art} alt={alt} width={14} height={14} />
      <Box position="absolute" top={0} bottom={0} left={0} right={0} alignItems="center" justifyContent="center">
        <Button key={key} plain label={'   '} onPress={onPress} />
      </Box>
    </Box>
  )

  const peakRecent = recent.reduce<TallyDay | undefined>((a, d) => (a === undefined || d.tokens > a.tokens ? d : a), undefined)

  return (
    <Box key="tally" position="relative" flexDirection="column" paddingX={1} overflow="hidden"
      backgroundColor={p.bg} borderStyle="round" borderColor={u.panel !== 'none' ? mix(p.accent, p.bg ?? DARK_BG, 0.45) : p.edge}>
      <Box key="tally-bar" flexDirection="row" alignItems="center">
        <Box key="tally-words" position="relative" flexDirection="row" flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
          <Box flexShrink={0} marginRight={1} alignItems="center">
            <Svg source={markSvg(p, st === null)} alt="tokentally" width={16} height={16} />
          </Box>
          {tot ? (
            <Box flexShrink={0} flexDirection="row">
              <Text bold color={p.text}>{short(tot.tokens)}</Text>
              <Text color={p.dim}>{tokensWord}</Text>
              {cfg.show.cost ? <Text color={p.dim}>{`  ·  ${usd(tot.cost_usd)}`}</Text> : null}
            </Box>
          ) : (
            <Text bold color={p.text}>tokentally</Text>
          )}
          {s && recent.length > 1 ? (
            <Box key="tally-spark" flexShrink={0} marginLeft={2} paddingX={1} alignItems="center"
              hover={{ scope: 'tally-spark', backgroundColor: p.hover }}>
              <Svg source={sparkSvg(recent.map(d => d.tokens), p, 58, 14)} alt="Tokens per day, the last 14 days" width={58} height={14} />
            </Box>
          ) : null}
          {s && cfg.show.streak ? (
            <Box key="tally-streak" flexShrink={0} marginLeft={1} paddingX={1} flexDirection="row" gap={1}
              hover={{ scope: 'tally-streak', backgroundColor: p.hover }}>
              <Svg source={flameSvg(s.current_streak > 0, p.accent, p.empty, p.bg ?? DARK_BG)} alt={`${s.current_streak} day streak`} width={16} height={16} />
              <Text color={p.text}>{`${s.current_streak}d`}</Text>
            </Box>
          ) : null}
          <Box key="tally-detail" position="relative" flexDirection="row" flexGrow={1} flexShrink={1} minWidth={8} marginLeft={2}>
            {u.isBusy ? (
              <Box flexShrink={0} marginRight={1} alignItems="center">
                <Svg source={dotsSvg(p.accent)} alt="reading" width={22} height={10} />
              </Box>
            ) : null}
            <Text color={u.error !== '' ? '#e0894f' : p.dim} wrap="truncate">{detailDrawn}</Text>
            {s && peakRecent ? (
              <Box key="tally-spark-tip" position="absolute" top={0} left={0} right={0} bottom={0} backgroundColor={p.bg}
                display="none" hover={{ scope: 'tally-spark', display: 'flex' }}>
                <Text color={p.dim} wrap="truncate">
                  {fit([`14 days ${short(recent.reduce((a, d) => a + d.tokens, 0))}`, `peak ${short(peakRecent.tokens)} on ${dayLabel(peakRecent.date)}`])}
                </Text>
              </Box>
            ) : null}
            {s ? (
              <Box key="tally-streak-tip" position="absolute" top={0} left={0} right={0} bottom={0} backgroundColor={p.bg}
                display="none" hover={{ scope: 'tally-streak', display: 'flex' }}>
                <Text color={p.dim} wrap="truncate">
                  {fit([`longest ${s.longest_streak}`, `${s.active_days} active of ${s.span_days} days`])}
                </Text>
              </Box>
            ) : null}
          </Box>
        </Box>
        <Box minWidth={1} />
        <Box key="tally-actions" flexShrink={0} flexDirection="row" alignItems="center" marginLeft={1}>
          <Box position="absolute" top={0} left={0} />
          {icon('band-update', refreshSvg(u.isBusy ? p.accent : p.text ?? p.dim, u.isBusy), u.isBusy ? 'Updating' : 'Update', false, doUpdate)}
          {icon('band-details', chartIconSvg(u.panel === 'details' ? p.accent : p.text ?? p.dim, u.panel === 'details'), 'Details', u.panel === 'details', () => openPanel('details'))}
          {icon('band-settings', cogSvg(u.panel === 'settings' ? p.accent : p.text ?? p.dim), 'Settings', u.panel === 'settings', () => openPanel('settings'))}
        </Box>
      </Box>
      {panelBox}
    </Box>
  )
}

// ---------- the module ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tokentally',
      description: 'Open the usage panel. Add "update" to refresh it, "settings", "bar" to show or hide the bar, or "upgrade" to check for a new version.',
    })
    const storedSettings = (await $.store.get('settings')) as Partial<TallySettings> | undefined
    if (storedSettings) {
      await update($, settings, () => ({
        ...DEFAULTS,
        ...storedSettings,
        show: { ...DEFAULTS.show, ...(storedSettings.show ?? {}) },
      }))
    }
    const storedStats = (await $.store.get('stats')) as TallyStats | undefined
    if (storedStats) await update($, stats, () => storedStats)

    return next(e)
  })

  on('command.run', { command: 'tokentally' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'bar') {
      const cfg = await read($, settings)
      await save($, { ...cfg, band: !cfg.band })
      return { text: cfg.band ? 'The tokentally bar is hidden. /tokentally bar brings it back.' : 'The tokentally bar is shown.' }
    }
    if (arg === 'upgrade' || arg === 'check') {
      return { text: await checkForUpdates($) }
    }
    await $.ui.open({ id: PANE, title: 'tokentally' })
    if (arg === 'settings') {
      await update($, ui, u => ({ ...u, view: 'settings' as const }))
      return { text: 'tokentally settings opened.' }
    }
    await update($, ui, u => ({ ...u, view: 'stats' as const }))
    if (arg === 'update') {
      void refresh($)
      return { text: 'Updating your usage…' }
    }

    return { text: 'tokentally opened.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const cfg = await read($, settings)
    if (e.props.hasSurvey || !cfg.band) return next(e)

    return band($, e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Progress } = els
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
    const cfg = await read($, settings)
    const u = await read($, ui)
    const p = paletteFor(cfg, 'pane')
    const compact = cfg.density === 'compact'

    const header = (
      <Box key="header" flexDirection="row" alignItems="center" justifyContent="space-between" marginBottom={compact ? 0 : 1}>
        <Box flexDirection="row">
          {Svg ? (
            <Box flexShrink={0} marginRight={1} alignItems="center">
              <Svg source={markSvg(p)} alt="tokentally" width={16} height={16} />
            </Box>
          ) : (
            <Text bold color={p.accent}>{'▦ '}</Text>
          )}
          <Text bold {...ink(p)}>tokentally</Text>
          <Text {...faint(p)}>{'  Claude Code usage'}</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button key="update" variant="primary" label={u.isBusy ? 'Updating…' : 'Update'}
            onPress={() => {
              if (!u.isBusy) void refresh($)
            }} />
          <Button key="settings" label={u.view === 'settings' ? 'Done' : 'Settings'}
            onPress={() =>
              update($, ui, x => ({ ...x, view: x.view === 'settings' ? ('stats' as const) : ('settings' as const) }))
            } />
        </Box>
      </Box>
    )

    const status = (
      <Box key="status" flexDirection="column">
        {u.isBusy ? <Progress label="Reading your Claude Code logs" /> : null}
        {u.error !== '' ? <Text color="#e0894f">{u.error}</Text> : null}
      </Box>
    )

    const body = u.view === 'settings' ? await settingsView($, e, '') : await detailsView($, e, '', e.props.bodyColumns - 2, false)

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={p.bg}>
        {header}
        {status}
        {body}
      </Box>
    )
  })
}
