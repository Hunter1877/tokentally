import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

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
  teal: '#2aa3b8',
  violet: '#9a82ee',
  orange: '#e8923a',
  cherry: '#e0698c',
}

const MODEL_COLORS = ['#2aa3b8', '#e8a04f', '#9d8fd6', '#8a94a3', '#6cc08a']

// Change a tag when the shape of its value changes: an earlier version's
// value is then declined and the initial one is used.
const stats = atom({ plugin: 'tokentally', key: 'stats' } as const, null, {
  shape: 'stats-1',
})
const settings = atom(
  { plugin: 'tokentally', key: 'settings' } as const,
  DEFAULTS,
  { shape: 'settings-1' },
)
const ui = atom(
  { plugin: 'tokentally', key: 'ui' } as const,
  { view: 'stats', isBusy: false, error: '', recap: '', recapBy: '' } as TallyUi,
  { shape: 'ui-1' },
)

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const toDate = (s: string): Date => new Date(`${s}T00:00:00Z`)
const iso = (d: Date): string => d.toISOString().slice(0, 10)
const dayLabel = (s: string): string => {
  const d = toDate(s)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

// ---------- colour ----------

const parseHex = (h: string): number[] => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const mixHex = (a: string, b: string, t: number): string => {
  const x = parseHex(a)
  const y = parseHex(b)
  const m = x.map((v, i) => Math.round(v * t + (y[i] ?? 0) * (1 - t)))
  return `#${m.map(v => v.toString(16).padStart(2, '0')).join('')}`
}

type Palette = {
  accent: string
  bg: string | undefined
  fg: string | undefined
  base: string
  empty: string
}

const paletteOf = (s: TallySettings): Palette => {
  const accent = ACCENTS[s.accent]
  if (s.appearance === 'light') {
    return { accent, bg: '#f4f6f8', fg: '#14181f', base: '#f4f6f8', empty: '#e3e7ec' }
  }
  if (s.appearance === 'dark') {
    return { accent, bg: '#0e1217', fg: '#e8ebef', base: '#0e1217', empty: '#242b34' }
  }
  return { accent, bg: undefined, fg: undefined, base: '#1c2128', empty: '#2b313a' }
}

// ---------- what the pane draws, as plain data ----------

const quantile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0

const weeksOf = (days: TallyDay[], count: number) => {
  const lastDay = days[days.length - 1]
  if (lastDay === undefined) return []
  const last = toDate(lastDay.date)
  const end = new Date(last.getTime() + (6 - last.getUTCDay()) * 86400000)
  const start = new Date(end.getTime() - (count * 7 - 1) * 86400000)
  const byDate = new Map(days.map(d => [d.date, d]))
  const active = days.filter(d => d.tokens > 0).map(d => d.tokens).sort((a, b) => a - b)
  const q0 = quantile(active, 0.25)
  const q1 = quantile(active, 0.5)
  const q2 = quantile(active, 0.75)
  const level = (v: number): number =>
    v <= 0 ? 0 : v <= q0 ? 1 : v <= q1 ? 2 : v <= q2 ? 3 : 4
  const weeks: { date: string; n: number; level: number; inRange: boolean }[][] = []
  for (let w = 0; w < count; w += 1) {
    const row = []
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(start.getTime() + (w * 7 + i) * 86400000)
      const key = iso(d)
      const day = byDate.get(key)
      row.push({
        date: key,
        n: d.getUTCDate(),
        level: day ? level(day.tokens) : 0,
        inRange: Boolean(day),
      })
    }
    weeks.push(row)
  }
  return weeks
}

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

// ---------- the module ----------

async function save($: EngineInterface, next: TallySettings): Promise<void> {
  await update($, settings, () => next)
  await $.store.set('settings', next)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tokentally',
      description: 'Open the usage panel. Add "update" to refresh it, or "settings".',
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

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Select, Progress } = $.ui.resolve(e)
    const cfg = await read($, settings)
    const u = await read($, ui)
    const st = await read($, stats)
    const now = await $.clock.now()
    const pal = paletteOf(cfg)
    const compact = cfg.density === 'compact'
    const cols = Math.max(30, e.props.bodyColumns)

    const setCfg = (patch: Partial<TallySettings>) => save($, { ...cfg, ...patch })
    const toggle = (key: TallyStatKey) =>
      save($, { ...cfg, show: { ...cfg.show, [key]: !cfg.show[key] } })

    const header = (
      <Box key="header" flexDirection="row" justifyContent="space-between" marginBottom={compact ? 0 : 1}>
        <Box flexDirection="row">
          <Text bold color={pal.accent}>tokentally</Text>
          <Text dimColor> Claude Code usage</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button
            key="update"
            variant="primary"
            label={u.isBusy ? 'Updating…' : 'Update'}
            onPress={() => {
              if (!u.isBusy) void refresh($)
            }}
          />
          <Button
            key="settings"
            label={u.view === 'settings' ? '← Back' : '⚙ Settings'}
            onPress={() =>
              update($, ui, x => ({ ...x, view: x.view === 'settings' ? ('stats' as const) : ('settings' as const) }))
            }
          />
        </Box>
      </Box>
    )

    const status = (
      <Box key="status" flexDirection="column">
        {u.isBusy && <Progress label="Reading your Claude Code logs" />}
        {u.error !== '' && <Text color="#e0894f">{u.error}</Text>}
      </Box>
    )

    // ----- settings view -----
    if (u.view === 'settings') {
      const heading = (t: string, hint?: string) => (
        <Box flexDirection="column" marginTop={compact ? 0 : 1}>
          <Text bold>{t}</Text>
          {hint !== undefined && <Text dimColor>{hint}</Text>}
        </Box>
      )

      return (
        <Box flexDirection="column" paddingX={1} backgroundColor={pal.bg}>
          {header}
          {status}
          {heading(
            'Update',
            'Reading your logs happens on this computer and uses no tokens. A model only writes the short recap.',
          )}
          <Select
            key="model"
            label="Recap written by"
            value={cfg.model}
            options={[
              { value: 'haiku', label: 'Haiku 5.5 (cheapest)' },
              { value: 'sonnet', label: 'Sonnet 5.5' },
            ]}
            onSelect={v => setCfg({ model: v as TallySettings['model'] })}
          />
          <Button
            key="recap"
            label={`${cfg.recap ? '✓' : '○'} Write a recap after each update`}
            onPress={() => setCfg({ recap: !cfg.recap })}
          />
          {heading('Appearance')}
          <Select
            key="accent"
            label="Accent"
            value={cfg.accent}
            options={[
              { value: 'teal', label: 'Teal' },
              { value: 'violet', label: 'Violet' },
              { value: 'orange', label: 'Orange' },
              { value: 'cherry', label: 'Cherry blossom' },
            ]}
            onSelect={v => setCfg({ accent: v as TallySettings['accent'] })}
          />
          <Select
            key="appearance"
            label="Background"
            value={cfg.appearance}
            options={[
              { value: 'auto', label: 'Match Claude Code' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
            onSelect={v => setCfg({ appearance: v as TallySettings['appearance'] })}
          />
          <Select
            key="density"
            label="Spacing"
            value={cfg.density}
            options={[
              { value: 'comfortable', label: 'Comfortable' },
              { value: 'compact', label: 'Compact' },
            ]}
            onSelect={v => setCfg({ density: v as TallySettings['density'] })}
          />
          <Select
            key="chartDays"
            label="Chart shows"
            value={cfg.chartDays}
            options={[
              { value: '14', label: 'Last 14 days' },
              { value: '30', label: 'Last 30 days' },
              { value: '60', label: 'Last 60 days' },
              { value: '90', label: 'Last 90 days' },
            ]}
            onSelect={v => setCfg({ chartDays: v as TallySettings['chartDays'] })}
          />
          {heading('Stats shown', 'Press one to show or hide it.')}
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            {STAT_LABELS.map(([key, label]) => (
              <Button
                key={`show-${key}`}
                label={`${cfg.show[key] ? '✓' : '○'} ${label}`}
                onPress={() => toggle(key)}
              />
            ))}
          </Box>
          <Box marginTop={compact ? 0 : 1}>
            <Button key="reset" plain label="Reset to defaults" onPress={() => save($, DEFAULTS)} />
          </Box>
        </Box>
      )
    }

    // ----- stats view -----
    if (st === null) {
      return (
        <Box flexDirection="column" paddingX={1} backgroundColor={pal.bg}>
          {header}
          {status}
          <Text color={pal.fg}>No usage has been read yet.</Text>
          <Text dimColor>Press Update to read your Claude Code logs. It stays on this computer.</Text>
        </Box>
      )
    }

    const s = st.summary
    const ageHours = (now - Date.parse(st.generated)) / 3600000
    const stamp = st.generated.replace('T', ' ').slice(0, 16)
    const cards: [TallyStatKey, string, string, string][] = [
      ['tokens', 'Total tokens', short(s.tokens), `${pct(s.cache_read / Math.max(1, s.tokens))} cache reads`],
      ['cost', 'Est. API cost', usd(s.cost_usd), `${usd(s.cost_usd / Math.max(1, s.active_days))} per active day`],
      ['carbon', 'Carbon (rough)', `${co2(s.co2_kg)} CO₂e`, `range ${co2(s.co2_kg_low)} to ${co2(s.co2_kg_high)}`],
      ['water', 'Water (rough)', water(s.water_l), `range ${water(s.water_l_low)} to ${water(s.water_l_high)}`],
      ['messages', 'Messages', commas(s.messages), `${commas(s.replies)} replies`],
      ['active', 'Active days', String(s.active_days), `of ${s.span_days} days`],
      ['streak', 'Streak', `${s.current_streak} days`, `longest ${s.longest_streak}`],
    ]
    const shownCards = cards.filter(([k]) => cfg.show[k])

    const section = (title: string, body: RenderChildren, hint?: string) => (
      <Box flexDirection="column" marginTop={compact ? 0 : 1}>
        <Text bold color={pal.fg}>{title}</Text>
        {hint !== undefined && !compact && <Text dimColor>{hint}</Text>}
        {body}
      </Box>
    )

    const calendar = () => {
      const weeks = weeksOf(st.days, cols >= 66 ? 12 : 8)
      const level = [pal.empty, ...[0.28, 0.5, 0.74, 1].map(t => mixHex(pal.accent, pal.base, t))]

      return (
        <Box flexDirection="column">
          <Box flexDirection="row">
            {DOW.map(d => (
              <Text key={d} dimColor>{` ${d.slice(0, 2)}  `}</Text>
            ))}
          </Box>
          {weeks.map(week => (
            <Box key={week[0]?.date ?? 'week'} flexDirection="row">
              {week.map(c =>
                c.inRange ? (
                  <Text key={c.date} backgroundColor={level[c.level] ?? pal.empty} color={c.level >= 3 ? '#ffffff' : pal.fg}>
                    {` ${String(c.n).padStart(2)}  `}
                  </Text>
                ) : (
                  <Text key={c.date}>{'     '}</Text>
                ),
              )}
            </Box>
          ))}
        </Box>
      )
    }

    const perDay = () => {
      const want = Number(cfg.chartDays)
      const n = Math.max(7, Math.min(want, cols - 4))
      const tail = st.days.slice(-n)
      const first = tail[0]
      const lastOne = tail[tail.length - 1]
      if (first === undefined || lastOne === undefined) return <Text dimColor>No days yet.</Text>
      const peak = tail.reduce((a, d) => (d.tokens > a.tokens ? d : a), first)
      const activeTail = tail.filter(d => d.tokens > 0)
      const avg = activeTail.length ? activeTail.reduce((a, d) => a + d.tokens, 0) / activeTail.length : 0
      const wd = DOW[toDate(peak.date).getUTCDay()] ?? ''

      return (
        <Box flexDirection="column">
          <Text color={pal.accent}>{sparkline(tail)}</Text>
          <Box flexDirection="row" justifyContent="space-between" width={tail.length}>
            <Text dimColor>{dayLabel(first.date)}</Text>
            <Text dimColor>{dayLabel(lastOne.date)}</Text>
          </Box>
          <Text dimColor>
            Peak {short(peak.tokens)} on {wd}, {dayLabel(peak.date)} · average {short(avg)} per active day
          </Text>
        </Box>
      )
    }

    const rowsView = (rows: TallyRow[], colors: boolean) => {
      const max = Math.max(1, ...rows.map(r => r.tokens))
      const total = Math.max(1, rows.reduce((a, r) => a + r.tokens, 0))
      const barW = Math.max(8, Math.min(18, cols - 44))
      const showFoot = !compact && (cfg.show.carbon || cfg.show.water)

      return (
        <Box flexDirection="column">
          {rows.map((r, i) => {
            const fill = Math.max(1, Math.round((r.tokens / max) * barW))
            const color = (colors ? MODEL_COLORS[i % MODEL_COLORS.length] : undefined) ?? pal.accent

            return (
              <Box key={r.name} flexDirection="column">
                <Box flexDirection="row">
                  <Text color={pal.fg}>{clip(r.name, 18).padEnd(19)}</Text>
                  <Text color={color}>{'█'.repeat(fill)}</Text>
                  <Text dimColor>{'░'.repeat(barW - fill)}</Text>
                  <Text color={pal.fg}>{` ${short(r.tokens).padStart(6)} ${pct(r.tokens / total).padStart(6)}`}</Text>
                  {cfg.show.cost && <Text dimColor>{` ~${usd(r.cost_usd)}`}</Text>}
                </Box>
                {showFoot && (
                  <Text dimColor>
                    {`${' '.repeat(19)}${[
                      cfg.show.carbon ? `~${co2(r.co2_kg)} CO₂e` : '',
                      cfg.show.water ? `~${water(r.water_l)} water` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}`}
                  </Text>
                )}
              </Box>
            )
          })}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={pal.bg}>
        {header}
        {status}
        {u.recap !== '' && (
          <Box flexDirection="column" marginBottom={compact ? 0 : 1}>
            <Text color={pal.fg}>{u.recap}</Text>
            <Text dimColor>Recap by {u.recapBy}</Text>
          </Box>
        )}
        {shownCards.length > 0 && (
          <Box flexDirection="row" flexWrap="wrap">
            {shownCards.map(([key, label, big, sub]) => (
              <Box
                key={key}
                flexDirection="column"
                borderStyle="round"
                borderColor={pal.accent}
                paddingX={1}
                marginRight={1}
                minWidth={compact ? 18 : 24}
              >
                <Text dimColor>{label}</Text>
                <Text bold color={pal.fg}>{big}</Text>
                {!compact && <Text dimColor>{sub}</Text>}
              </Box>
            ))}
          </Box>
        )}
        {cfg.show.calendar && section('Activity calendar', calendar(), 'Darker means more tokens that day.')}
        {cfg.show.perday && section('Tokens per day', perDay())}
        {cfg.show.models && section('By model', rowsView(st.models, true), `Subagents ran ${short(s.subagent_tokens)} of all tokens.`)}
        {cfg.show.projects && section('By project', rowsView(topRows(st.projects, 8), false), "Grouped by the last folder of each session's directory.")}
        <Box marginTop={compact ? 0 : 1}>
          <Text dimColor>
            Updated {stamp}
            {ageHours > 48 ? ' · over 2 days old, press Update' : ''} · {st.files_scanned} log files · cost, carbon and water are estimates
          </Text>
        </Box>
      </Box>
    )
  })
}
