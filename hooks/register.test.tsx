import type { AgentInfo, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const PANE = {
  plugin: 'agent-monitor',
  component: 'Pane',
  requestId: 'agent-monitor',
  props: {
    title: 'Agent Monitor',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const agent = (over: Partial<AgentInfo> = {}): AgentInfo =>
  ({
    id: 'a1',
    description: 'Vercel-style UI mockup',
    type: 'web-engineer',
    status: 'running',
    kind: 'local_agent',
    taskStatus: 'running',
    label: 'Vercel-style UI mockup',
    startTime: 0,
    cwd: '/',
    tokenCount: 1000,
    tokenSamples: [1000],
    hasRow: true,
    ...over,
  }) as AgentInfo

type World = { now: number; agents: () => AgentInfo[]; stored?: unknown; sets: unknown[] }

function engine(on: On, w: World) {
  on('clock.now', () => ({ value: w.now }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: w.agents() }))
  on('command.register', () => ({ value: { command: 'agent-monitor' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'disabled' } }))
  on('store.get', () => ({ value: w.stored }))
  on('store.set', (_, e) => {
    w.sets.push(e.value)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
}

const tick = ($: Engine) =>
  $.command.run({ command: 'agent-monitor', args: '' } as Parameters<Engine['command']['run']>[0])

const start = ($: Engine, surface: 'desktop' | 'terminal' = 'desktop') =>
  $.session.start({ cwd: '/', surface, isInteractive: true })

const mount = ($: Engine, surface: 'desktop' | 'terminal' | 'mobile' = 'desktop', placement = 'dock') =>
  $.ui.mount({ ...PANE, props: { ...PANE.props, placement }, surface } as Parameters<Engine['ui']['mount']>[0])

/** The floor's picture, from a fresh mount. */
async function floor($: Engine): Promise<string> {
  const ui = await mount($)
  const svg = await ui.find({ type: 'Svg' })
  await ui.unmount()
  return String(svg?.props.source ?? '')
}

test('the floor is the default: the agent sits at desk 1, typing, its file on the roster', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: 'C:/app/mockup.html', content: 'x', agentId: 'a1' })
  await tick($)

  const ui = await mount($)
  const svg = await ui.find({ type: 'Svg' })
  expect(svg?.props.isInteractive).toBe(true)
  expect(String(svg?.props.alt)).toContain('1 working')
  const source = String(svg?.props.source)
  expect(source.startsWith('<svg')).toBe(true)
  // Sized from the pane (60 columns of 7.55 px), so the app does not fall back
  // to a 300 x 150 frame; as tall as that width needs.
  const [, vw, vh] = source.match(/viewBox="0 0 (\d+) (\d+)"/) ?? []
  expect(svg?.props.width).toBe(Math.round(61 * 7.55))
  expect(svg?.props.height).toBe(Math.round((60 * 7.55 * Number(vh)) / Number(vw)))
  expect(source).toContain('preserveAspectRatio="xMidYMin meet"')
  expect(source).toContain('class="armA"') // typing
  expect(source).toContain('class="wrt tl wr0"') // a file being written on screen
  expect(source.length).toBeLessThan(131_072)
  expect((await ui.find({ type: 'Text', text: /Writing a file/ }))?.text).toContain('Writing a file')
  expect((await ui.find({ type: 'Text', text: /mockup\.html/ }))?.text).toContain('1 write')
  expect(await ui.find({ type: 'Button', key: 'view-a1' })).toBeDefined()
  await ui.unmount()
})

test('a wider pane draws a larger floor', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await tick($)

  const size = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' } as Parameters<
      Engine['ui']['mount']
    >[0])
    const svg = await ui.find({ type: 'Svg' })
    await ui.unmount()
    return { width: Number(svg?.props.width), height: Number(svg?.props.height) }
  }
  const narrow = await size(43)
  const wide = await size(86)
  expect(narrow.height).toBeGreaterThan(200) // was a 150 px frame
  expect(wide.width / narrow.width).toBeGreaterThan(1.9)
  expect(wide.height / narrow.height).toBeGreaterThan(1.9)
})

test('photos and crops get their own screens; the screen holds a kind for a few seconds', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await $.tool.call({ tool: 'Read', file_path: 'C:/site/north_01.JPG', agentId: 'a1' })
  await tick($)
  expect((await floor($)).includes('class="fa"')).toBe(true) // photos flicking

  // A crop right after: the screen keeps the photos for now...
  w.now += 3_000
  await $.tool.call({ tool: 'Bash', command: 'python -c "from PIL import Image; Image.open(p).crop(b)"', agentId: 'a1' })
  await tick($)
  expect((await floor($)).includes('class="fa"')).toBe(true)

  // ...and switches once it has shown them long enough.
  w.now += 12_000
  await tick($)
  const later = await floor($)
  expect(later.includes('class="cr tb"')).toBe(true)
  const ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /Cropping images/ }))?.text).toContain('Cropping images')
  await ui.unmount()
})

test('the text list is one press away and keeps its stuck flag', async ($, on) => {
  let tokens = 1000
  const w: World = { now: 1_000, agents: () => [agent({ tokenCount: tokens })], sets: [] }
  engine(on, w)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: 'C:/app/mockup.html', content: 'x', agentId: 'a1' })
  await tick($)

  let ui = await mount($)
  await ui.press({ key: 'show-list' })
  await ui.unmount()
  expect(w.sets).toEqual(['list'])

  ui = await mount($)
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /1 running/ }))?.text).toContain('1 running')
  expect((await ui.find({ type: 'Text', text: /mockup\.html/ }))?.text).toContain('Write')
  await ui.unmount()

  // Five quiet minutes: no tool call, no new tokens.
  w.now += 300_000
  await tick($)
  ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /looks stuck/ }))?.text).toContain('no activity for 5m')
  await ui.unmount()

  // It writes again: back to active.
  tokens = 2500
  w.now += 2_000
  await tick($)
  ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /looks stuck/ })).toBeUndefined()
  await ui.unmount()
})

test('a stuck agent is red on the floor, with its reason on the roster', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'a1' })
  w.now += 300_000
  await tick($)

  const source = await floor($)
  expect(source).toContain('class="rgp"') // pulsing red rug
  expect(source).toContain('#e5484d')
  const ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /no activity for 5m/ }))?.text).toContain('⚠')
  await ui.unmount()
})

test('a watched agent that finishes walks out, then frees its desk', async ($, on) => {
  let status: AgentInfo['status'] = 'running'
  const w: World = { now: 1_000, agents: () => [agent({ status })], sets: [] }
  engine(on, w)
  await start($)
  await tick($)

  status = 'completed'
  w.now += 2_000
  await tick($)
  let source = await floor($)
  expect(source).toContain('class="lv0"') // walking to the door
  expect(source).toContain('M50 48.5l7 7 14-14') // check mark on its screen

  w.now += 7_000
  await tick($)
  source = await floor($)
  expect(source.includes('class="lv0"')).toBe(false)

  w.now += 300_000
  await tick($)
  const ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /No helpers running/ }))?.text).toContain('No helpers')
  expect((await ui.find({ type: 'Text', text: /✓ Vercel/ }))?.text).toContain('Vercel-style UI mockup')
  await ui.unmount()
})

test('an agent already finished when first seen goes straight to Finished', async ($, on) => {
  const w: World = { now: 60_000, agents: () => [agent({ status: 'completed', taskStatus: 'completed' })], sets: [] }
  engine(on, w)
  await start($)
  await tick($)

  let ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /working/ }))?.text).toContain('1 done')
  expect((await ui.find({ type: 'Text', text: /✓/ }))?.text).toContain('Vercel-style UI mockup')
  expect(String((await ui.find({ type: 'Svg' }))?.props.source).includes('class="lv')).toBe(false)
  await ui.press({ key: 'show-list' })
  await ui.unmount()

  ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /0 running/ }))?.text).toContain('1 done')
  await ui.unmount()
})

test('two agents get desks 1 and 2; Desks view shows a card for each', async ($, on) => {
  const w: World = {
    now: 5_000,
    agents: () => [agent(), agent({ id: 'a2', description: 'Crop facade bays', type: 'general-purpose', startTime: 1_000 })],
    sets: [],
  }
  engine(on, w)
  await start($)
  await $.tool.call({ tool: 'WebSearch', query: 'facade', agentId: 'a2' })
  await tick($)

  let ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /On the web/ }))?.text).toContain('On the web')
  await ui.press({ key: 'show-desks' })
  await ui.unmount()

  ui = await mount($)
  expect(await ui.find({ type: 'Box', key: 'card-a1' })).toBeDefined()
  expect(await ui.find({ type: 'Box', key: 'card-a2' })).toBeDefined()
  expect((await ui.findAll({ type: 'Svg' })).length).toBe(2)
  await ui.unmount()
})

test('the terminal draws no pictures: it keeps the text list', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($, 'terminal')
  await tick($)

  const ui = await mount($, 'terminal')
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'show-floor' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /1 running/ }))?.text).toContain('1 running')
  await ui.unmount()
})

test('the view chosen last time comes back', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], stored: 'desks', sets: [] }
  engine(on, w)
  await start($)
  await tick($)

  const ui = await mount($)
  expect(await ui.find({ type: 'Box', key: 'card-a1' })).toBeDefined()
  await ui.unmount()
})

test('minimized, it shows a head per running agent and the count', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await tick($)

  const ui = await mount($, 'desktop', 'widget')
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /working/ }))?.text).toContain('1 working')
  await ui.unmount()
})

const gremlinsIn = (source: string): string[] => [...new Set([...source.matchAll(/clipPath id="(\w+)cut"/g)].map(m => m[1]!))]

test('with no helpers running, the main gremlin holds desk 1', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [], sets: [] }
  engine(on, w)
  await start($)
  await tick($)
  expect(gremlinsIn(await floor($))).toEqual(['Original'])
})

test('agents at desks at once each get a different gremlin, and keep it', async ($, on) => {
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
  const w: World = { now: 5_000, agents: () => ids.map((id, i) => agent({ id, startTime: i })), sets: [] }
  engine(on, w)
  await start($)
  await tick($)
  const first = gremlinsIn(await floor($))
  expect(first.length).toBe(6) // Original, Pip, Delta, Curl, Moss, Specs: one each
  w.now += 2_000
  await tick($)
  expect(gremlinsIn(await floor($)).sort()).toEqual([...first].sort())
})

test('a full office of 25 desks stays under the app limit for one drawing', async ($, on) => {
  const w: World = {
    now: 5_000,
    agents: () => Array.from({ length: 25 }, (_, i) => agent({ id: `a${i}`, startTime: i })),
    sets: [],
  }
  engine(on, w)
  await start($)
  for (let i = 0; i < 25; i++) await $.tool.call({ tool: 'Write', file_path: `C:/f${i}.ts`, content: 'x', agentId: `a${i}` })
  await tick($)
  const source = await floor($)
  expect(source.length).toBeLessThan(131_072)
  expect(gremlinsIn(source).length).toBe(6)
})

test('a small office draws the textured gremlins', async ($, on) => {
  const w: World = { now: 1_000, agents: () => [agent()], sets: [] }
  engine(on, w)
  await start($)
  await tick($)
  expect(await floor($)).toContain('d="M-16') // a band of the wash texture
})

test('a board an earlier version stored is declined', async ($, on) => {
  on('state.get', () => ({ value: { value: { at: 5, rows: [{ id: 'old', title: 'old', level: 'ok' }] }, version: 1 } }))
  const ui = await mount($)
  expect((await ui.find({ type: 'Text', text: /No helpers running/ }))?.text).toContain('No helpers')
  await ui.unmount()
})
