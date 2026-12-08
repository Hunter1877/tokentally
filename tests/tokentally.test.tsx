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

const stubUpdate = (on: Stand, asked: string[]) => {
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
  on('fs.read', () => ({ value: JSON.stringify(STATS) }))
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
