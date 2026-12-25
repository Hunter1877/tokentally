import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'tokentally',
  component: 'Pane',
  requestId: 'tokentally',
  props: {
    title: 'tokentally',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const BAR = {
  plugin: 'tokentally',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 110,
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const day = (date: string, tokens: number) => ({
  date,
  tokens,
  replies: tokens > 0 ? 4 : 0,
  messages: tokens > 0 ? 2 : 0,
  cost_usd: tokens / 1e6,
  co2_kg: tokens / 1e9,
  water_l: tokens / 1e8,
  models: { 'Opus 5.5': tokens },
})

const row = (name: string, tokens: number) => ({
  name,
  tokens,
  replies: 10,
  output: Math.round(tokens / 50),
  cost_usd: tokens / 1e6,
  co2_kg: tokens / 1e9,
  water_l: tokens / 1e8,
})

const STATS = {
  generated: '2026-12-07T09:00:00',
  files_scanned: 12,
  summary: {
    tokens: 3000000,
    input: 100000,
    cache_write: 400000,
    cache_read: 2400000,
    output: 100000,
    replies: 40,
    messages: 20,
    active_days: 3,
    span_days: 5,
    current_streak: 2,
    longest_streak: 2,
    subagent_tokens: 500000,
    cost_usd: 12.5,
    energy_kwh: 0.5,
    co2_kg: 0.175,
    co2_kg_low: 0.05,
    co2_kg_high: 0.5,
    water_l: 1,
    water_l_low: 0.5,
    water_l_high: 2,
    first_day: '2026-12-03',
    today: '2026-12-07',
  },
  days: [
    day('2026-12-03', 1000000),
    day('2026-12-04', 0),
    day('2026-12-05', 500000),
    day('2026-12-06', 1500000),
    day('2026-12-07', 0),
  ],
  models: [row('Opus 5.5', 3000000)],
  projects: [row('demo', 3000000)],
}

// What the engine would answer when the update runs: the log reader prints
// "ok ...", the stats file is read back, and a model writes the recap.
const NOW = Date.parse('2026-12-07T10:00:00')

type Stand = (event: string, hook: (...args: any[]) => unknown) => void

const stubUpdate = (on: Stand, asked: string[], data: unknown = STATS) => {
  on('clock.now', () => ({ value: NOW }))
  on('store.set', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('process.run', () => ({
    value: {
      exitCode: 0,
      stdout: 'ok 12 files 3000000 tokens',
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('fs.read', () => ({ value: JSON.stringify(data) }))
  on('model.complete', (_, e) => {
    asked.push(String((e as { model?: string }).model))

    return {
      value: {
        isAnswered: true as const,
        text: 'Three active days, mostly cache reads.',
        usage: {
          input_tokens: 10,
          output_tokens: 10,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    }
  })
}

test('before the first update the pane asks for one', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /No usage has been read yet/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'update' })).toBeTruthy()
  await ui.unmount()
})

test('Update reads the logs and shows the numbers and the recap', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'update' })

  expect(await ui.find({ type: 'Text', text: /3\.00B|3\.0M|3000000/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Three active days/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Recap by Haiku/ })).toBeTruthy()
  // Haiku is the default.
  expect(asked).toEqual(['haiku'])
  await ui.unmount()
})

test('the setting picks which model writes the recap', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'settings' })
  await $.ui.select({ plugin: 'tokentally', key: 'model', value: 'sonnet' })
  await $.ui.press({ plugin: 'tokentally', key: 'update' })

  expect(asked).toEqual(['sonnet'])
  await ui.unmount()
})

test('a stat that is switched off is not drawn', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'update' })
  expect(await ui.find({ type: 'Text', text: /Carbon \(rough\)/ })).toBeTruthy()

  await $.ui.press({ plugin: 'tokentally', key: 'settings' })
  await $.ui.press({ plugin: 'tokentally', key: 'show-carbon' })
  await $.ui.press({ plugin: 'tokentally', key: 'settings' })

  expect(await ui.find({ type: 'Text', text: /Carbon \(rough\)/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Total tokens/ })).toBeTruthy()
  await ui.unmount()
})

test('a missing Python is reported, not thrown', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('process.run', () => {
    throw new Error('spawn python3 ENOENT')
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'update' })

  expect(await ui.find({ type: 'Text', text: /Python 3 was not found/ })).toBeTruthy()
  await ui.unmount()
})

test('the bar above the prompt starts empty and fills on its refresh button', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  expect(await bar.find({ type: 'Text', text: /No usage read yet/ })).toBeTruthy()

  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
  expect(await bar.find({ type: 'Text', text: /3\.0M/ })).toBeTruthy()
  expect(await bar.find({ type: 'Text', text: /2d/ })).toBeTruthy()
  expect(asked).toEqual(['haiku'])
  await bar.unmount()
})

test('the cog opens settings in the bar, and the model pick there is kept', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  expect(await bar.find({ type: 'Select', key: 'band-model' })).toBeTruthy()
  await $.ui.select({ plugin: 'tokentally', key: 'band-model', value: 'sonnet' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })

  expect(asked).toEqual(['sonnet'])
  await bar.unmount()
})

test('the totals setting limits the bar and the tiles to the last N days', async ($, on) => {
  const asked: string[] = []
  // 3M all time, of which only 1M falls in the last 30 days.
  stubUpdate(on, asked, { ...STATS, days: [day('2026-10-01', 2000000), day('2026-12-06', 1000000)] })
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
  expect(await bar.find({ type: 'Text', text: /^3\.0M$/ })).toBeTruthy()

  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  await $.ui.select({ plugin: 'tokentally', key: 'band-totalRange', value: '30' })
  expect(await bar.find({ type: 'Text', text: /^1\.0M$/ })).toBeTruthy()
  expect(await bar.find({ type: 'Text', text: /tokens \(30d\)/ })).toBeTruthy()

  await $.ui.press({ plugin: 'tokentally', key: 'band-details' })
  expect(await bar.find({ type: 'Text', text: /last 30 days/ })).toBeTruthy()
  await bar.unmount()
})

test('the details button opens the numbers under the bar',async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-details' })
  expect(await bar.find({ type: 'Text', text: /Total tokens/ })).toBeTruthy()
  expect(await bar.find({ type: 'Text', text: /By model/ })).toBeTruthy()
  await bar.unmount()
})

test('Check for updates runs the plugin update and says what happened', async ($, on) => {
  const ran: string[] = []
  const toasts: string[] = []
  on('clock.now', () => ({ value: NOW }))
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    ran.push(argv.join(' '))
    const out = argv.includes('marketplace') ? 'updated marketplace' : 'Plugin "tokentally" updated from 0.2.3 to 0.2.4'
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-check-updates' })
  expect(ran).toEqual(['claude plugin marketplace update tokentally', 'claude plugin update tokentally@tokentally'])
  expect(toasts.some(t => /0\.2\.3 to 0\.2\.4/.test(t))).toBe(true)

  const cmd = await $.command.run({
    command: 'tokentally',
    args: 'upgrade',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(cmd.text).toMatch(/updated from 0\.2\.3 to 0\.2\.4/)
  await bar.unmount()
})

test('settings show the version beside the title', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  on('fs.read', (_, e) => {
    const path = String((e as { path?: string }).path ?? '')
    return { value: path.endsWith('plugin.json') ? JSON.stringify({ name: 'tokentally', version: '9.8.7' }) : '' }
  })
  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  expect(await bar.find({ type: 'Text', text: /^v9\.8\.7$/ })).toBeTruthy()
  expect(await bar.find({ type: 'Button', key: 'band-check-updates' })).toBeTruthy()
  await bar.unmount()
})

test('the terminal gets the bar as words and plain buttons', async ($, on) => {
  on('clock.now', () => ({ value: NOW }))
  const bar = await $.ui.mount({ ...BAR, surface: 'terminal' })
  expect(await bar.find({ type: 'Button', key: 'band-update' })).toBeTruthy()
  expect(await bar.find({ type: 'Button', key: 'band-settings' })).toBeTruthy()
  await bar.unmount()
})

// A year of real use: many days, models and projects, so the bar's tree is as big as it gets.
const BIG = {
  ...STATS,
  days: Array.from({ length: 90 }, (_, i) =>
    day(new Date(Date.UTC(2026, 8, 9) + i * 86400000).toISOString().slice(0, 10), i % 5 === 0 ? 0 : 1e6 + i * 37000),
  ),
  models: Array.from({ length: 6 }, (_, i) => row(`Model ${i}`, 9e8 - i * 1e8)),
  projects: Array.from({ length: 20 }, (_, i) => row(`project-${i}`, 5e8 - i * 2e7)),
}

for (const columns of [60, 110]) {
  test(`the bar's panels still draw with a lot of data, ${columns} columns`, async ($, on) => {
    const asked: string[] = []
    stubUpdate(on, asked, BIG)
    on('ui.toast', () => ({ value: undefined }))

    const bar = await $.ui.mount({ ...BAR, props: { ...BAR.props, bodyColumns: columns }, surface: 'desktop' })
    await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
    await $.ui.press({ plugin: 'tokentally', key: 'band-details' })
    expect(await bar.find({ type: 'Text', text: /By project/ })).toBeTruthy()
    await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
    expect(await bar.find({ type: 'Select', key: 'band-model' })).toBeTruthy()
    await bar.unmount()
  })
}

test('/tokentally update opens the pane and refreshes the numbers', async ($, on) => {
  const asked: string[] = []
  stubUpdate(on, asked)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const ran = await $.command.run({
    command: 'tokentally',
    args: 'update',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })
  expect(ran.text).toMatch(/Updating/)

  // The command answers at once and the update finishes behind it.
  let found = false
  for (let i = 0; i < 200 && !found; i += 1) {
    found = Boolean(await ui.find({ type: 'Text', text: /Three active days/ }))
  }
  expect(found).toBe(true)
  expect(asked).toEqual(['haiku'])
  await ui.unmount()
})

test('the bar can count the last 24 hours instead of today', async ($, on) => {
  const asked: string[] = []
  // One slot inside the window (2M) and one that has aged out of it.
  const at = (hoursAgo: number) => NOW / 1000 - hoursAgo * 3600
  stubUpdate(on, asked, { ...STATS, recent: [[at(30), 7000000], [at(2), 2000000]] })
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  await $.ui.select({ plugin: 'tokentally', key: 'band-dayLine', value: '24h' })
  expect(await bar.find({ type: 'Text', text: /last 24hrs 2\.0M/ })).toBeTruthy()
  await bar.unmount()
})

test('Relaunch mod reloads plugins, and says so when the session cannot', async ($, on) => {
  const ran: string[] = []
  const toasts: string[] = []
  let names = ['reload-plugins']
  on('clock.now', () => ({ value: NOW }))
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('command.list', () => ({ value: names.map(name => ({ name, description: '', source: 'builtin' as const })) }))
  on('command.run', (_, e) => {
    ran.push((e as { command: string }).command)
    return { text: '' }
  })

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-settings' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-relaunch' })
  expect(ran).toEqual(['reload-plugins'])

  names = []
  await $.ui.press({ plugin: 'tokentally', key: 'band-relaunch' })
  expect(ran).toEqual(['reload-plugins'])
  expect(toasts.some(t => /Start a new session/.test(t))).toBe(true)
  await bar.unmount()
})

test('each day in the calendar and the daily chart names its tokens on hover', async ($, on) => {
  stubUpdate(on, [])
  on('ui.toast', () => ({ value: undefined }))

  const bar = await $.ui.mount({ ...BAR, surface: 'desktop' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-update' })
  await $.ui.press({ plugin: 'tokentally', key: 'band-details' })

  const charts = (await bar.findAll({ type: 'Svg' }))
    .map(c => JSON.stringify(c))
    .filter(c => /Activity calendar|Tokens per day, the last \d+ days/.test(c))
    // The bar's little 14-day chart shares the alt wording and has no tooltips.
    .filter(c => !c.includes('the last 14 days'))
  expect(charts.length).toBe(2)
  for (const drawn of charts) {
    expect(drawn).toContain('isInteractive')
    expect(drawn).toContain('1.5M tokens</title>')
  }
  await bar.unmount()
})
