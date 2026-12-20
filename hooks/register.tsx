import { atom, read, update } from 'claude-code'
import type { AgentInfo, Elements, EngineInterface, Register } from 'claude-code'

import type { Activity, Board, Kind, Level, Pose, Row, Screen, View } from '../types'
import { CHARACTERS } from './gremlins.js'
import type { Character, GremlinPose } from './gremlins.js'

type Dollar = EngineInterface
type Core = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>
type Art = Core & Pick<Elements['desktop'], 'Svg'>
const quiet = (): undefined => undefined

const PANE = 'agent-monitor'
const TITLE = 'Agent Monitor'
const TICK_MS = 2_000
/** No tool call and no new tokens for this long: amber "quiet". */
const SLOW_MS = 90_000
/** ...for this long: red "looks stuck", one toast + notification. */
const STUCK_MS = 240_000
/** One tool call still running after this long: red too. */
const LONG_TOOL_MS = 600_000
const KEEP_DONE = 8
/** A tool call in the last 20 s: the gremlin is working at it. */
const WORK_MS = 20_000
/** The drawing changes what the screen shows at most this often. */
const STICKY_MS = 12_000
/** A finished agent keeps its desk (chair rolled back, check on screen) this long. */
const KEEP_SEAT_MS = 300_000
/** ...and walks out the door during the first seconds. */
const LEAVE_MS = 6_000
const MAX_DESKS = 25
/** The app draws no Svg longer than 131,072 characters; stay under it. */
const SVG_BUDGET = 128_000

// Change a shape tag when its fields change: it declines what an earlier
// version stored, which outlives a reload.
const activity = atom(
  { plugin: 'agent-monitor', key: 'activity' } as const,
  {} as Record<string, Activity>,
  { shape: 'activity-3' },
)
const board = atom(
  { plugin: 'agent-monitor', key: 'board' } as const,
  { at: 0, rows: [] } as Board,
  { shape: 'board-3' },
)
const viewAtom = atom({ plugin: 'agent-monitor', key: 'view' } as const, 'floor' as View, {
  shape: 'view-1',
})
const VIEWS: readonly View[] = ['floor', 'desks', 'list']
const isView = (v: unknown): v is View => v === 'floor' || v === 'desks' || v === 'list'

const blank = (now: number): Activity => ({
  tool: '',
  detail: '',
  running: 0,
  toolStartedAt: 0,
  lastActivityAt: now,
  toolCount: 0,
  tokens: 0,
  tokensChangedAt: now,
  endedAt: 0,
  endSeen: false,
  warned: false,
  kind: '',
  shownKind: '',
  shownAt: 0,
  counts: {},
  desk: -1,
  character: -1,
})

const short = (s: string, n: number): string =>
  s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s

const fileName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** mcp__server__tool_name -> tool_name */
const toolName = (t: string): string => (t.startsWith('mcp__') ? t.split('__').pop() ?? t : t)

/** A one-line summary of a tool call's input. */
function describe(input: Record<string, unknown>): string {
  const s = (k: string): string => {
    const v = input[k]
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  }
  if (s('command')) return s('command')
  if (s('file_path')) return fileName(s('file_path'))
  if (s('notebook_path')) return fileName(s('notebook_path'))
  if (s('url')) return s('url').replace(/^https?:\/\//, '')
  if (s('query')) return s('query')
  if (s('pattern')) return s('pattern')
  if (s('description')) return s('description')
  if (s('skill')) return s('skill')
  if (s('prompt')) return s('prompt')
  return ''
}

const IMAGE = /\.(png|jpe?g|webp|gif|bmp|heic|heif|tiff?)$/i
const IMAGE_WORK = /\b(crop|thumbnail|resize|mogrify|magick|PIL|Image\.open|cv2|ffmpeg|sharp)\b/i

/** What a tool call is about, for the drawing. */
function kindOf(tool: string, input: Record<string, unknown>): Kind {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  if (tool === 'Read') return IMAGE.test(s('file_path')) ? 'photos' : 'read'
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') return 'write'
  if (tool === 'Bash' || tool === 'PowerShell') return IMAGE_WORK.test(s('command')) ? 'crop' : 'command'
  if (tool === 'Grep' || tool === 'Glob' || tool === 'ToolSearch' || tool === 'LSP') return 'search'
  if (tool === 'WebFetch' || tool === 'WebSearch' || /browser|chrome|navigate/i.test(tool)) return 'web'
  if (tool === 'Agent' || tool === 'Task' || tool === 'SendMessage') return 'delegate'
  return 'tool'
}

const KIND: Record<Kind, { label: string; unit: string; one: string }> = {
  photos: { label: 'Reading photos', unit: 'photos', one: 'photo' },
  crop: { label: 'Cropping images', unit: 'image jobs', one: 'image job' },
  write: { label: 'Writing a file', unit: 'writes', one: 'write' },
  read: { label: 'Reading files', unit: 'reads', one: 'read' },
  command: { label: 'Running a command', unit: 'commands', one: 'command' },
  search: { label: 'Searching', unit: 'searches', one: 'search' },
  web: { label: 'On the web', unit: 'pages', one: 'page' },
  delegate: { label: 'Briefing a helper', unit: 'helpers', one: 'helper' },
  tool: { label: 'Using a tool', unit: 'tool calls', one: 'tool call' },
}

function countsText(c: Partial<Record<Kind, number>>): string {
  return (Object.entries(c) as [Kind, number][])
    .sort((x, y) => y[1] - x[1])
    .slice(0, 2)
    .map(([k, n]) => `${n} ${n === 1 ? KIND[k].one : KIND[k].unit}`)
    .join(' · ')
}

function dur(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ${String(sec % 60).padStart(2, '0')}s`
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`
}

const tok = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

const isEnded = (a: AgentInfo): boolean =>
  a.status === 'completed' || a.status === 'failed' || a.status === 'killed'

function levelOf(a: AgentInfo, act: Activity, now: number): { level: Level; idleMs: number } {
  if (a.status === 'failed' || a.status === 'killed') return { level: 'failed', idleMs: 0 }
  if (isEnded(a)) return { level: 'done', idleMs: 0 }
  const lastLife = Math.max(
    a.startTime,
    act.lastActivityAt,
    act.tokensChangedAt,
    a.lastRequest?.at ?? 0,
  )
  const idleMs = now - lastLife
  // A teammate waiting for a message is resting, not stuck.
  if (a.status === 'idle' || a.status === 'waiting') return { level: 'ok', idleMs }
  if (act.running > 0 && now - act.toolStartedAt > LONG_TOOL_MS) return { level: 'stuck', idleMs }
  if (act.running > 0) return { level: 'ok', idleMs } // a tool is working
  if (idleMs >= STUCK_MS) return { level: 'stuck', idleMs }
  if (idleMs >= SLOW_MS) return { level: 'slow', idleMs }
  return { level: 'ok', idleMs }
}

function poseOf(a: AgentInfo, act: Activity, level: Level, now: number): { pose: Pose; screen: Screen } {
  if (level === 'done') return { pose: 'done', screen: 'check' }
  if (level === 'failed') return { pose: 'failed', screen: 'cross' }
  if (level === 'stuck') return { pose: 'stuck', screen: 'frozen' }
  if (level === 'slow') return { pose: 'quiet', screen: 'think' }
  if (a.status === 'idle' || a.status === 'waiting') return { pose: 'wait', screen: 'idle' }
  if (act.shownKind && (act.running > 0 || now - act.lastActivityAt < WORK_MS)) {
    return { pose: 'work', screen: act.shownKind }
  }
  return { pose: 'think', screen: 'think' }
}

const holdsDesk = (a: AgentInfo, x: Activity, now: number): boolean =>
  !isEnded(a) || (x.endSeen && now - x.endedAt < KEEP_SEAT_MS)

/** Each agent keeps its desk while it runs; a newcomer takes the first free one. */
function assignDesks(next: Record<string, Activity>, agents: AgentInfo[], now: number): void {
  const taken = new Set<number>()
  for (const a of agents) {
    const x = next[a.id]
    if (!x) continue
    if (holdsDesk(a, x, now) && x.desk >= 0 && !taken.has(x.desk)) taken.add(x.desk)
    else if (x.desk >= 0) next[a.id] = { ...x, desk: -1 }
  }
  for (const a of [...agents].sort((p, q) => p.startTime - q.startTime)) {
    const x = next[a.id]
    if (!x || x.desk >= 0 || !holdsDesk(a, x, now)) continue
    let d = 0
    while (taken.has(d)) d++
    if (d >= MAX_DESKS) break
    taken.add(d)
    next[a.id] = { ...x, desk: d }
  }
  // Each seated agent keeps one gremlin; a newcomer gets one nobody at a desk
  // has yet, starting from the one its id picks, while any are left.
  const worn = new Set<number>()
  for (const a of agents) {
    const x = next[a.id]
    if (x && x.desk >= 0 && x.character >= 0) worn.add(x.character)
  }
  for (const a of [...agents].sort((p, q) => p.startTime - q.startTime)) {
    const x = next[a.id]
    if (!x || x.desk < 0 || x.character >= 0) continue
    const first = pickCharacter(a.id)
    let c = first
    for (let i = 0; i < CHARACTERS.length; i++) {
      const k = (first + i) % CHARACTERS.length
      if (!worn.has(k)) {
        c = k
        break
      }
    }
    worn.add(c)
    next[a.id] = { ...next[a.id]!, character: c }
  }
}

/** Reads the agents, merges what the tool hook saw, writes the board. */
async function refresh($: Dollar): Promise<void> {
  const now = await $.clock.now()
  let agents: AgentInfo[]
  try {
    agents = await $.agent.list()
  } catch {
    return
  }

  const acts = await update($, activity, map => {
    const next: Record<string, Activity> = {}
    for (const a of agents) {
      const prev = map[a.id]
      const base = prev ?? blank(a.startTime)
      const ended = isEnded(a)
      // Already finished the first time the monitor saw it: no walk-out.
      const endSeen = ended ? (base.endedAt ? base.endSeen : prev !== undefined) : false
      const catchUp =
        base.kind !== '' && base.kind !== base.shownKind && now - base.shownAt >= STICKY_MS
      next[a.id] = {
        ...base,
        tokens: a.tokenCount,
        tokensChangedAt: a.tokenCount !== base.tokens ? now : base.tokensChangedAt,
        endedAt: ended ? base.endedAt || now : 0,
        endSeen,
        shownKind: catchUp ? base.kind : base.shownKind,
        shownAt: catchUp ? now : base.shownAt,
      }
    }
    assignDesks(next, agents, now)
    return next
  })

  const rows: Row[] = agents
    .map(a => {
      const act = acts[a.id] ?? blank(a.startTime)
      const { level, idleMs } = levelOf(a, act, now)
      const { pose, screen } = poseOf(a, act, level, now)
      const title = a.description || a.name || a.type
      const label = a.label && a.label.trim() !== title.trim() ? a.label.trim() : ''
      const sinceEnd = now - act.endedAt
      return {
        id: a.id,
        title,
        type: a.type,
        status: a.status,
        label,
        startTime: a.startTime,
        endedAt: act.endedAt,
        tool: act.tool,
        detail: act.detail,
        isToolRunning: act.running > 0,
        toolStartedAt: act.toolStartedAt,
        toolCount: act.toolCount,
        tokens: a.tokenCount,
        idleMs,
        level,
        pose,
        screen,
        kind: act.shownKind,
        counts: act.counts,
        desk: act.desk,
        character: act.character >= 0 ? act.character : pickCharacter(a.id),
        recent: isEnded(a) && act.endSeen && sinceEnd < KEEP_SEAT_MS,
        leaving: level === 'done' && act.endSeen && sinceEnd < LEAVE_MS,
      }
    })
    // running first (stuck on top), then finished, newest first
    .sort((x, y) => {
      const rank = (r: Row) => ({ stuck: 0, slow: 1, ok: 2, failed: 3, done: 4 })[r.level]
      return rank(x) - rank(y) || y.startTime - x.startTime
    })

  // Warn once per quiet spell.
  const fresh = rows.filter(r => r.level === 'stuck' && !acts[r.id]?.warned)
  const recovered = rows.filter(r => r.level !== 'stuck' && acts[r.id]?.warned)
  if (fresh.length || recovered.length) {
    await update($, activity, map => {
      const next = { ...map }
      const mark = (id: string, warned: boolean) => {
        const cur = next[id]
        if (cur) next[id] = { ...cur, warned }
      }
      for (const r of fresh) mark(r.id, true)
      for (const r of recovered) mark(r.id, false)
      return next
    })
    for (const r of fresh) {
      const why = r.isToolRunning
        ? `one ${toolName(r.tool)} call has run ${dur(now - r.toolStartedAt)}`
        : `no activity for ${dur(r.idleMs)}`
      const text = `Agent "${short(r.title, 40)}" looks stuck: ${why}.`
      void Promise.resolve($.ui.toast(text, { timeoutMs: 10_000 })).catch(quiet)
      void Promise.resolve($.ui.notify(text, { title: TITLE })).catch(quiet)
    }
  }

  const live = rows.filter(r => r.level !== 'done' && r.level !== 'failed')
  const stuck = live.filter(r => r.level === 'stuck').length
  void Promise.resolve(
    $.ui.status(
      live.length ? `agents: ${live.length} running${stuck ? ` · ${stuck} stuck` : ''}` : undefined,
    ),
  ).catch(quiet)

  // Nothing running and nothing changed: leave the pane alone.
  const prev = await read($, board)
  const same = JSON.stringify(prev.rows) === JSON.stringify(rows)
  if (!live.length && same) return
  await update($, board, () => ({ at: now, rows }))
}

// ===========================================================================
// The drawing: the gremlins, their desks and the office floor, as SVG.
// The same code as the approved mockups (desk-view-v1, floor-view-v2).
// ===========================================================================

/** The gremlin an agent's id picks, before desks are shared out. */
function pickCharacter(key: string): number {
  let h = 7
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h % CHARACTERS.length
}

/** A row's gremlin: Original, Pip, Delta, Curl, Moss or Specs (hooks/gremlins.ts). */
const charOf = (r: Pick<Row, 'character'>): Character => CHARACTERS[r.character] ?? CHARACTERS[0]!

function mix(hex: string, to: string, t: number): string {
  const a = parseInt(hex.slice(1), 16)
  const b = parseInt(to.slice(1), 16)
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t)
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type Pal = Record<
  | 'desk' | 'deskTop' | 'deskFront' | 'leg' | 'legBack' | 'bezel' | 'bezelLine' | 'kb' | 'chair' | 'chairD'
  | 'mug' | 'steam' | 'off' | 'floor' | 'floorLine' | 'slabR' | 'slabL' | 'wallR' | 'wallL' | 'wallEdge'
  | 'win' | 'winFrame' | 'door' | 'knob' | 'pill' | 'pillLine' | 'card' | 'cardLine' | 'ink' | 'dim',
  string
> & { shadow: number }

const LIGHT: Pal = {
  desk: '#aab1bd', deskTop: '#bec4ce', deskFront: '#99a1ae', leg: '#959dab', legBack: '#a8afbb', bezel: '#2b303a', bezelLine: 'none',
  kb: '#d0d5dd', chair: '#6b7381', chairD: '#5a6170', mug: '#e5e8ee', steam: '#9aa3b0', shadow: 0.09, off: '#1b1f26',
  floor: '#ebe8e1', floorLine: '#dcd8cf', slabR: '#d8d4ca', slabL: '#cdc9be', wallR: '#f4f2ed', wallL: '#e4e1d9', wallEdge: '#d0ccc2',
  win: '#d3e5f2', winFrame: '#b9c3ce', door: '#cbc5b8', knob: '#8f897d', pill: '#ffffff', pillLine: '#d6d2c8', card: '#ffffff', cardLine: '#d9d5cc', ink: '#1f1e1d', dim: '#8a877f',
}
const DARK: Pal = {
  desk: '#5c6473', deskTop: '#6b7482', deskFront: '#4e5664', leg: '#4b5261', legBack: '#555d6b', bezel: '#101318', bezelLine: '#3a404c',
  kb: '#828a99', chair: '#444b59', chairD: '#373d49', mug: '#bcc3cf', steam: '#6e7684', shadow: 0.32, off: '#0b0d10',
  floor: '#2e2d2a', floorLine: '#3a3934', slabR: '#252422', slabL: '#1f1e1c', wallR: '#393834', wallL: '#32312d', wallEdge: '#4a4943',
  win: '#2b3a4b', winFrame: '#4a5462', door: '#45423b', knob: '#7a756a', pill: '#2b2a28', pillLine: '#46453f', card: '#302f2c', cardLine: '#4a4944', ink: '#ecebe6', dim: '#9b988f',
}

function paletteCss(p: Pal): string {
  return (
    `.d{fill:${p.desk}}.dl{fill:${p.leg}}.dt{fill:${p.deskTop}}.df{fill:${p.deskFront}}.dlb{fill:${p.legBack}}` +
    `.bz{fill:${p.bezel};stroke:${p.bezelLine};stroke-width:1}.kb{fill:${p.kb}}.ch{fill:${p.chair}}.chd{fill:${p.chairD}}` +
    `.mg{fill:${p.mug}}.mgh{stroke:${p.mug}}.stm{stroke:${p.steam}}.sh{fill:#000;opacity:${p.shadow}}.off{fill:${p.off}}` +
    `.fl{fill:${p.floor}}.fll{stroke:${p.floorLine}}.sr{fill:${p.slabR}}.sl{fill:${p.slabL}}.wr{fill:${p.wallR}}.wl{fill:${p.wallL}}` +
    `.we{stroke:${p.wallEdge}}.wn{fill:${p.win}}.wf{stroke:${p.winFrame}}.dr{fill:${p.door}}.kn{fill:${p.knob}}` +
    `.pl{fill:${p.pill};stroke:${p.pillLine}}.cd{fill:${p.card};stroke:${p.cardLine}}.ink{fill:${p.ink}}.dim{fill:${p.dim}}`
  )
}

/** Colors follow the app's light or dark mode; motion stops under reduced motion. */
const SEAT_CSS =
  paletteCss(LIGHT) +
  `@media (prefers-color-scheme:dark){${paletteCss(DARK)}}` +
  `.tb{transform-box:fill-box;transform-origin:center}.tl{transform-box:fill-box;transform-origin:0 50%}` +
  `@keyframes tp{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.8px)}}` +
  `@keyframes bl{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.12)}}` +
  `@keyframes br{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.3px)}}` +
  `@keyframes gl{0%,100%{opacity:.16}50%{opacity:.32}}` +
  `@keyframes pu{0%,100%{opacity:.55}50%{opacity:1}}` +
  `@keyframes st{0%{transform:translateY(0);opacity:0}30%{opacity:.75}100%{transform:translateY(-9px);opacity:0}}` +
  `@keyframes fa{0%,42%{opacity:1;transform:translateX(0)}50%,92%{opacity:0;transform:translateX(-5px)}100%{opacity:1;transform:translateX(0)}}` +
  `@keyframes cr{0%,100%{transform:scale(1)}50%{transform:scale(.74)}}` +
  `@keyframes wr{0%{transform:scaleX(0)}35%,85%{transform:scaleX(1);opacity:1}100%{transform:scaleX(1);opacity:0}}` +
  `@keyframes cu{0%,49%{opacity:1}50%,100%{opacity:0}}` +
  `@keyframes sc{from{transform:translateY(0)}to{transform:translateY(-25px)}}` +
  `@keyframes mg{0%,100%{transform:translate(0,0)}25%{transform:translate(20px,7px)}50%{transform:translate(32px,-3px)}75%{transform:translate(10px,11px)}}` +
  `@keyframes me{0%,100%{transform:scaleX(1)}50%{transform:scaleX(.08)}}` +
  `@keyframes da{to{stroke-dashoffset:-10}}` +
  `@keyframes ro{to{transform:rotate(360deg)}}` +
  `@keyframes dt{0%,100%{opacity:.25}50%{opacity:.9}}` +
  `@keyframes rg{0%,100%{opacity:.12}50%{opacity:.3}}` +
  `@keyframes bo{from{transform:translateY(0)}to{transform:translateY(-3px)}}` +
  `.armA{animation:tp .46s ease-in-out infinite}.armB{animation:tp .46s ease-in-out infinite .23s}` +
  `.eye{animation:bl 5.5s infinite}.brw{animation:br 4.2s ease-in-out infinite}.brf{animation:br 2.6s ease-in-out infinite}` +
  `.glow{animation:gl 3.2s ease-in-out infinite}.pu{animation:pu 2s ease-in-out infinite}` +
  `.st1{animation:st 3.4s ease-out infinite}.st2{animation:st 3.4s ease-out infinite 1.7s}` +
  `.fa{animation:fa 3.2s ease-in-out infinite}.fb{animation:fa 3.2s ease-in-out infinite -1.6s}` +
  `.cr{animation:cr 2.8s ease-in-out infinite}.wrt{animation:wr 3.6s ease-out infinite}.cu{animation:cu 1s steps(1) infinite}` +
  `.wr1{animation-delay:.34s}.wr2{animation-delay:.68s}.wr3{animation-delay:1.02s}.wr4{animation-delay:1.36s}` +
  `.sc{animation:sc 2.6s linear infinite}.mgd{animation:mg 4.4s ease-in-out infinite}.me{animation:me 2.4s ease-in-out infinite}` +
  `.da{animation:da .9s linear infinite}.ro{animation:ro 4s linear infinite}` +
  `.d1{animation:dt 1.8s ease-in-out infinite}.d2{animation:dt 1.8s ease-in-out infinite .3s}.d3{animation:dt 1.8s ease-in-out infinite .6s}` +
  `.rgp{animation:rg 2s ease-in-out infinite}.bob{animation:bo .3s ease-in-out infinite alternate}` +
  `.still .scr *{animation:none!important}` +
  `.hv .card{opacity:0;transition:opacity .15s;pointer-events:none}.hv:hover .card{opacity:1}` +
  `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`

const DEFS =
  `<defs><clipPath id="sc"><rect x="28" y="30" width="64" height="36" rx="2"/></clipPath>` +
  `<filter id="bl" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="8"/></filter></defs>`

const isStill = (pose: Pose): boolean =>
  pose === 'quiet' || pose === 'stuck' || pose === 'done' || pose === 'failed' || pose === 'empty'

/** The empty desk's color, where nobody sits to give it one. */
const NOBODY = '#94a3b8'

/**
 * One seat in its own 200 x 120 frame: `card` is v1's flat desk, `floor` the
 * 2.5D one. `textured` draws the gremlin with its wash texture; a crowded floor
 * draws it flat to stay under the app's size cap for one drawing.
 */
function seatBody(pose: Pose, screen: Screen, ch: Character | null, variant: 'card' | 'floor', textured = true): string {
  const A = ch ? ch.accent : NOBODY
  const Ad = ch ? ch.dark : mix(NOBODY, '#000000', 0.22)
  const Al = mix(A, '#ffffff', 0.55)
  const seated = pose !== 'done' && pose !== 'failed' && pose !== 'empty'
  const floor = variant === 'floor'
  let s = `<g class="${isStill(pose) ? 'still' : ''}">`
  s += floor
    ? `<ellipse class="sh" cx="100" cy="104" rx="88" ry="6"/>`
    : `<ellipse class="sh" cx="100" cy="108" rx="84" ry="3.4"/>`
  if (pose === 'work' || pose === 'think') {
    s += `<ellipse class="glow" cx="60" cy="50" rx="38" ry="25" fill="${A}" filter="url(#bl)"/>`
  }

  const chairAt =
    pose === 'done' || pose === 'failed' ? 'translate(17 3) rotate(9 150 100)'
    : pose === 'empty' ? 'translate(-6 4)'
    : pose === 'wait' ? 'rotate(-5 150 104)'
    : pose === 'stuck' ? 'rotate(3.5 150 104) translate(0 2.5)'
    : ''
  s += `<g transform="${chairAt}">`
  s +=
    `<rect class="ch" x="126" y="50" width="48" height="42" rx="11"/>` +
    `<rect class="chd" x="148" y="88" width="4" height="12"/><rect class="chd" x="133" y="98.5" width="34" height="3" rx="1.5"/>` +
    `<circle class="chd" cx="135" cy="103.5" r="2"/><circle class="chd" cx="150" cy="103.5" r="2"/><circle class="chd" cx="165" cy="103.5" r="2"/>`
  if (seated && ch) s += gremlin(pose as GremlinPose, ch, textured)
  s += `</g>`

  const monitor =
    `<rect class="bz" x="54" y="69" width="12" height="11" rx="1"/><rect class="bz" x="46" y="77.5" width="28" height="3" rx="1.5"/>` +
    `<rect class="bz" x="24" y="26" width="72" height="44" rx="5"/><g class="scr" clip-path="url(#sc)">${screenOf(screen, A, Al)}</g>` +
    (screen === 'off' ? `<circle cx="90" cy="67.6" r=".9" fill="#5b6270"/>` : '')
  if (floor) {
    s += `<rect class="dlb" x="27" y="74" width="3.4" height="24"/><rect class="dlb" x="169.6" y="74" width="3.4" height="24"/>`
    s += `<polygon class="dt" points="17,71 183,71 188,80 12,80"/>`
    s += monitor
    s += `<rect class="kb" x="98" y="76" width="30" height="3.5" rx="1.5"/>`
    s += `<rect class="df" x="12" y="80" width="176" height="5" rx="1"/><rect class="dl" x="20" y="85" width="4" height="21"/><rect class="dl" x="176" y="85" width="4" height="21"/>`
  } else {
    s += monitor
    s += `<rect class="kb" x="98" y="76.5" width="30" height="3.5" rx="1.5"/>`
    s += `<rect class="d" x="12" y="80" width="176" height="6" rx="2.5"/><rect class="dl" x="20" y="86" width="4" height="20"/><rect class="dl" x="176" y="86" width="4" height="20"/>`
  }
  s += `<rect class="mg" x="176" y="71" width="8" height="9" rx="1.6"/><path class="mgh" d="M184 73.4a2.4 2.4 0 0 1 0 4.8" fill="none" stroke-width="1.5"/>`
  if (pose === 'wait' || pose === 'think') {
    s +=
      `<path class="stm st1" d="M178.6 69q-1.6-2.4 0-4.8t0-4.8" fill="none" stroke-width="1.1" stroke-linecap="round"/>` +
      `<path class="stm st2" d="M181.6 69q-1.6-2.4 0-4.8t0-4.8" fill="none" stroke-width="1.1" stroke-linecap="round"/>`
  }
  // Arms on the keyboard, outlined like the gremlins are.
  const arm = `stroke="#161c25" stroke-width=".9"`
  if (pose === 'work') {
    s += `<rect class="armA" x="113" y="71.6" width="24" height="6" rx="3" fill="${Ad}" ${arm}/><rect class="armB" x="117" y="74.4" width="22" height="6" rx="3" fill="${A}" ${arm}/>`
  } else if (pose === 'think' || pose === 'quiet') {
    s += `<rect x="114" y="73" width="23" height="6" rx="3" fill="${Ad}" ${arm}/><rect x="119" y="75.2" width="20" height="6" rx="3" fill="${A}" ${arm}/>`
  }
  if (pose === 'think') {
    s += `<circle class="d1" cx="172" cy="37" r="1.8" fill="${Al}"/><circle class="d2" cx="178" cy="30" r="2.4" fill="${Al}"/><circle class="d3" cx="185.5" cy="22" r="3.1" fill="${Al}"/>`
  }
  if (pose === 'quiet') {
    s +=
      `<circle cx="180" cy="27" r="8" fill="#e0a030"/><circle cx="180" cy="27" r="4.6" fill="none" stroke="#fff" stroke-width="1.3"/>` +
      `<path d="M180 24.4V27h2.2" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>`
  }
  if (pose === 'stuck') {
    s += `<g class="pu"><circle cx="180" cy="27" r="8" fill="#e5484d"/><rect x="179" y="21.6" width="2" height="7" rx="1" fill="#fff"/><circle cx="180" cy="31.4" r="1.2" fill="#fff"/></g>`
  }
  return s + `</g>`
}

/** v1's seat picture, for the Desks view. */
function seatSvg(pose: Pose, screen: Screen, ch: Character | null): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="200" height="120">${DEFS}<style>${SEAT_CSS}</style>` +
    seatBody(pose, screen, ch, 'card') +
    `</svg>`
  )
}

/**
 * A gremlin in the seat's frame. The art is drawn in a 52 x 72 box whose
 * origin sits at (124, 28) in the seat, where the chair is.
 */
function gremlin(pose: GremlinPose, ch: Character, textured = true): string {
  const breathe = pose === 'wait' ? 'brw' : pose === 'work' || pose === 'think' ? 'brf' : ''
  return (
    `<g transform="translate(124 28)"><defs>${ch.defs}</defs>` +
    `<g class="tb"><g class="${breathe}">${textured ? ch.body : ch.flat}${ch.faces[pose] ?? ch.faces.quiet}</g></g></g>`
  )
}

function facadeA(): string {
  let w = ''
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) w += `<rect x="${42.4 + c * 5.9}" y="${40.5 + r * 5.4}" width="3.4" height="3.1" fill="#eef3f7" opacity=".92"/>`
  }
  return (
    `<rect x="33" y="33" width="54" height="30" rx="1.5" fill="#a8cbe6"/><rect x="40" y="37.5" width="26" height="25.5" fill="#b88a68"/>${w}` +
    `<rect x="66" y="45" width="15" height="18" fill="#8d97a8"/><rect x="69" y="48" width="3" height="3" fill="#e3e9ef"/><rect x="75" y="48" width="3" height="3" fill="#e3e9ef"/>` +
    `<rect x="69" y="54" width="3" height="3" fill="#e3e9ef"/><rect x="75" y="54" width="3" height="3" fill="#e3e9ef"/><rect x="33" y="60.5" width="54" height="2.5" fill="#6f7782"/>`
  )
}

function facadeB(): string {
  let w = ''
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 4; c++) w += `<rect x="${48.6 + c * 6.2}" y="${37.4 + r * 4.9}" width="2.6" height="3.4" fill="#ffe3b8" opacity=".9"/>`
  }
  return (
    `<rect x="33" y="33" width="54" height="30" rx="1.5" fill="#f3c6a0"/><circle cx="40" cy="39" r="3" fill="#ffd36b"/>` +
    `<rect x="46" y="35" width="28" height="28" fill="#6f7d98"/>${w}<rect x="33" y="60.5" width="54" height="2.5" fill="#5f6672"/>`
  )
}

const TEXT_LINES = [46, 54, 34, 50, 26]
const lines = (fill: string): string =>
  TEXT_LINES.map((w, i) => `<rect x="33" y="${35.5 + i * 6}" width="${w}" height="2.6" rx="1.3" fill="${fill}"/>`).join('')

function screenOf(screen: Screen, A: string, Al: string): string {
  const bg = `<rect x="28" y="30" width="64" height="36" fill="#0d1219"/>`
  switch (screen) {
    case 'photos':
      return bg + `<g class="fa">${facadeA()}</g><g class="fb">${facadeB()}</g>`
    case 'crop':
      return (
        bg + facadeA() + `<rect x="33" y="33" width="54" height="30" fill="#000" opacity=".28"/>` +
        `<g class="cr tb"><rect x="37" y="36" width="46" height="24" fill="none" stroke="#fff" stroke-width="1.2" stroke-dasharray="3 2"/>` +
        `<rect x="35.6" y="34.6" width="3" height="3" fill="#fff"/><rect x="81.4" y="34.6" width="3" height="3" fill="#fff"/>` +
        `<rect x="35.6" y="58.4" width="3" height="3" fill="#fff"/><rect x="81.4" y="58.4" width="3" height="3" fill="#fff"/></g>`
      )
    case 'write':
      return (
        bg +
        TEXT_LINES.map((w, i) => `<rect class="wrt tl wr${i}" x="33" y="${35.5 + i * 6}" width="${w}" height="2.6" rx="1.3" fill="${Al}"/>`).join('') +
        `<rect class="cu" x="61" y="59.5" width="1.6" height="4" fill="${Al}"/>`
      )
    case 'read':
      return bg + lines('#5d6a80') + `<rect class="glow" x="31" y="40.6" width="58" height="6" rx="1" fill="${A}" opacity=".28"/>`
    case 'command': {
      let l = ''
      for (let i = 0; i < 12; i++) l += `<rect x="33" y="${33 + i * 5}" width="${[30, 44, 22, 38, 26][i % 5]}" height="2" rx="1" fill="#7ee2a8" opacity=".8"/>`
      return (
        bg + `<g class="sc">${l}</g><rect x="28" y="57" width="64" height="9" fill="#0d1219"/>` +
        `<path d="M33 59.5l2.6 2-2.6 2" fill="none" stroke="#7ee2a8" stroke-width="1.2"/><rect class="cu" x="38" y="59.3" width="3.2" height="4.4" fill="#7ee2a8"/>`
      )
    }
    case 'search':
      return (
        bg + lines('#4a5568') +
        `<g class="mgd"><circle cx="42" cy="42" r="5" fill="${Al}" fill-opacity=".18" stroke="${Al}" stroke-width="1.6"/><path d="M45.6 45.6l3.6 3.6" stroke="${Al}" stroke-width="2" stroke-linecap="round"/></g>`
      )
    case 'web':
      return (
        bg + `<circle cx="60" cy="48" r="12" fill="${A}" fill-opacity=".14" stroke="${Al}" stroke-width="1.4"/>` +
        `<path d="M48 48h24M50 42h20M50 54h20" stroke="${Al}" stroke-width="1" opacity=".7"/>` +
        `<ellipse class="me tb" cx="60" cy="48" rx="6" ry="12" fill="none" stroke="${Al}" stroke-width="1.3"/>`
      )
    case 'delegate':
      return (
        bg + `<rect x="54" y="34" width="12" height="8" rx="2" fill="${Al}"/><rect x="38" y="53" width="12" height="8" rx="2" fill="${Al}" opacity=".8"/>` +
        `<rect x="70" y="53" width="12" height="8" rx="2" fill="${Al}" opacity=".8"/><path class="da" d="M60 42v5H44v6M60 47h16v6" fill="none" stroke="${Al}" stroke-width="1.2" stroke-dasharray="2 3"/>`
      )
    case 'tool':
      return bg + `<g class="ro tb"><circle cx="60" cy="48" r="7.5" fill="none" stroke="${Al}" stroke-width="3.6" stroke-dasharray="2.4 2.3"/></g><circle cx="60" cy="48" r="3.6" fill="${Al}"/>`
    case 'think':
      return bg + lines('#334055')
    case 'idle':
      return bg + `<circle class="pu" cx="60" cy="48" r="2.6" fill="${Al}" opacity=".5"/>`
    case 'off':
      return `<rect class="off" x="28" y="30" width="64" height="36"/>`
    case 'check':
      return bg + `<path d="M50 48.5l7 7 14-14" fill="none" stroke="#46b07a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
    case 'cross':
      return bg + `<path d="M52.5 40.5l15 15m0-15l-15 15" fill="none" stroke="#e5484d" stroke-width="3" stroke-linecap="round"/>`
    case 'frozen':
      return (
        bg + lines('#2c3443') +
        `<circle cx="60" cy="48" r="8" fill="none" stroke="#e5484d" stroke-width="2.4" stroke-dasharray="30 60" stroke-linecap="round" transform="rotate(-90 60 48)"/>`
      )
  }
  return bg
}

type FloorDesk = {
  n: number
  pose: Pose
  screen: Screen
  char: Character
  title: string
  act: string
  actColor: string
  detail: string
  type: string
  leaving: boolean
}

const TA = 90
const TB = 45
const WALLH = 50
/** Space above the walls, for the hover cards of the back desks. */
const TOP = 14
/** The picture's own size against its viewBox, for a surface that sizes it from the markup. */
const ZOOM = 2
const SEAT = 0.7
const SLAB = 7
/**
 * CSS pixels in one pane column on the desktop app: it counts `bodyColumns` as the
 * body's width over `1ch`, the "0" of its 14 px UI font. The floor is sized from it,
 * so it fills the pane and grows with it (the app gives a picture this large a
 * 300 x 150 frame unless the hook names its size).
 */
const CH_PX = 7.55

function floorShape(n: number): { W: number; D: number } {
  const W = n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5
  return { W, D: Math.max(2, Math.ceil(n / W)) }
}

/** The office: a 2:1 isometric floor and walls, a 2.5D desk on each tile. */
function floorSvg(desks: (FloorDesk | null)[], textured = true): { source: string; vbW: number; vbH: number } {
  const { W, D } = floorShape(desks.length)
  const ox = 16 + D * TA
  const oy = WALLH + TOP
  const P = (x: number, y: number, z = 0): [number, number] => [ox + (x - y) * TA, oy + (x + y) * TB - z]
  const vbW = Math.round((W + D) * TA + 32)
  const vbH = Math.round(oy + (W + D) * TB + SLAB + 10)
  const r1 = (v: number) => Math.round(v * 10) / 10
  const pts = (...ps: [number, number][]) => ps.map(p => `${r1(p[0])},${r1(p[1])}`).join(' ')
  const poly = (cls: string, ...ps: [number, number][]) => `<polygon class="${cls}" points="${pts(...ps)}"/>`

  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}" width="${Math.round(vbW * ZOOM)}" height="${Math.round(vbH * ZOOM)}" preserveAspectRatio="xMidYMin meet" font-family="system-ui,-apple-system,'Segoe UI',sans-serif">`
  s += DEFS

  // back walls: windows on the right one, the door on the left one
  const WIN0 = Math.round(WALLH * 0.28)
  const WIN1 = Math.round(WALLH * 0.8)
  const DOORH = Math.round(WALLH * 0.74)
  s += poly('wl', P(0, 0), P(0, D), P(0, D, WALLH), P(0, 0, WALLH))
  s += poly('wr', P(0, 0), P(W, 0), P(W, 0, WALLH), P(0, 0, WALLH))
  for (let i = 0; i < W; i++) {
    s += poly('wn', P(i + 0.16, 0, WIN0), P(i + 0.84, 0, WIN0), P(i + 0.84, 0, WIN1), P(i + 0.16, 0, WIN1))
    s += `<path class="wf" fill="none" stroke-width="1.4" d="M${pts(P(i + 0.5, 0, WIN0))}L${pts(P(i + 0.5, 0, WIN1))}M${pts(P(i + 0.16, 0, (WIN0 + WIN1) / 2))}L${pts(P(i + 0.84, 0, (WIN0 + WIN1) / 2))}"/>`
  }
  const door = { y0: D - 0.66, y1: D - 0.3 }
  s += poly('dr', P(0, door.y0), P(0, door.y1), P(0, door.y1, DOORH), P(0, door.y0, DOORH))
  const knob = P(0, door.y1 - 0.06, Math.round(DOORH * 0.48))
  s += `<circle class="kn" cx="${r1(knob[0])}" cy="${r1(knob[1])}" r="1.6"/>`
  s += `<path class="we" fill="none" stroke-width="2" stroke-linejoin="round" d="M${pts(P(0, D, WALLH))}L${pts(P(0, 0, WALLH))}L${pts(P(W, 0, WALLH))}"/>`

  // the floor, a slab with a visible front edge
  s += poly('sl', P(0, D), P(W, D), P(W, D, -SLAB), P(0, D, -SLAB))
  s += poly('sr', P(W, 0), P(W, D), P(W, D, -SLAB), P(W, 0, -SLAB))
  s += poly('fl', P(0, 0), P(W, 0), P(W, D), P(0, D))
  let grid = ''
  for (let i = 1; i < W; i++) grid += `M${pts(P(i, 0))}L${pts(P(i, D))}`
  for (let j = 1; j < D; j++) grid += `M${pts(P(0, j))}L${pts(P(W, j))}`
  if (grid) s += `<path class="fll" fill="none" stroke-width="1" d="${grid}"/>`

  // desks, back to front
  const cells = desks.map((d, k) => ({ d, k, i: k % W, j: Math.floor(k / W) }))
  const order = [...cells].sort((a, b) => a.i + a.j - (b.i + b.j) || a.i - b.i)
  let walkCss = ''
  let walkers = ''
  let hover = ''
  for (const { d, k, i, j } of order) {
    const C = P(i + 0.5, j + 0.5)
    if (d) {
      const rug = d.pose === 'stuck' ? '#e5484d' : d.pose === 'quiet' ? '#e0a030' : d.char.accent
      const op = d.pose === 'done' || d.pose === 'failed' ? 0.07 : 0.15
      s += `<polygon${d.pose === 'stuck' ? ' class="rgp"' : ''} fill="${rug}" opacity="${op}" points="${pts(P(i + 0.1, j + 0.1), P(i + 0.9, j + 0.1), P(i + 0.9, j + 0.9), P(i + 0.1, j + 0.9))}"/>`
    }
    const tx = r1(C[0] - 100 * SEAT)
    const ty = r1(C[1] - 102 * SEAT)
    s +=
      `<g transform="translate(${tx} ${ty}) scale(${SEAT})"${d ? '' : ' opacity=".55"'}>` +
      seatBody(d ? d.pose : 'empty', d ? d.screen : 'off', d ? d.char : null, 'floor', textured) +
      `</g>`
    // desk number on the floor in front of the desk
    const nx = r1(C[0])
    const ny = r1(C[1] + 19)
    s +=
      `<rect class="pl" x="${r1(nx - 8)}" y="${r1(ny - 6.5)}" width="16" height="13" rx="4" stroke-width="1"/>` +
      `<text x="${nx}" y="${r1(ny + 3.6)}" text-anchor="middle" font-size="9.5" font-weight="700" ${d ? `fill="${d.char.dark}"` : 'class="dim"'}>${k + 1}</text>`
    // the gremlin that just finished walks to the door
    if (d && d.leaving) {
      const G: [number, number] = [C[0] + 50 * SEAT, C[1] - 7 * SEAT]
      const T = P(0, (door.y0 + door.y1) / 2)
      const dx = r1(T[0] - G[0])
      const dy = r1(T[1] - G[1] + 4)
      walkCss +=
        `@keyframes lv${k}{0%{transform:translate(0,0);opacity:1}82%{opacity:1}100%{transform:translate(${dx}px,${dy}px);opacity:0}}` +
        `.lv${k}{animation:lv${k} 4.5s ease-in-out forwards}`
      walkers +=
        `<g class="lv${k}"><g transform="translate(${r1(G[0] - 150 * SEAT)} ${r1(G[1] - 98 * SEAT)}) scale(${SEAT})"><g class="bob">` +
        gremlin('walk', d.char, textured) +
        `</g></g></g>`
    }
    // the card a hover shows
    const cw = 158
    const ch = d ? 50 : 24
    const cx = r1(Math.max(4, Math.min(vbW - cw - 4, C[0] - cw / 2)))
    const cy = r1(Math.max(4, C[1] - 58 - ch))
    hover +=
      `<g class="hv"><polygon fill="#000" fill-opacity="0" points="${pts(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1))}"/>` +
      `<g class="card"><rect class="cd" x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="7" stroke-width="1"/>` +
      (d
        ? `<text x="${r1(cx + 9)}" y="${r1(cy + 15)}" font-size="10.5" font-weight="650" class="ink">${esc(short(d.title, 27))}</text>` +
          `<text x="${r1(cx + 9)}" y="${r1(cy + 29)}" font-size="10" font-weight="600" fill="${d.actColor}">${esc(short(d.act, 30))}</text>` +
          `<text x="${r1(cx + 9)}" y="${r1(cy + 42)}" font-size="9.5" class="dim">${esc(short([d.char.name, d.detail, d.type].filter(Boolean).join(' · '), 32))}</text>`
        : `<text x="${r1(cx + 9)}" y="${r1(cy + 15.5)}" font-size="10" class="dim">Desk ${k + 1} · free</text>`) +
      `</g></g>`
  }
  s += walkers + hover
  s += `<style>${SEAT_CSS}${walkCss}</style>`
  return { source: s + `</svg>`, vbW, vbH }
}

/** The minimized pane: one small gremlin per running agent, drawn flat. */
function headsSvg(heads: { char: Character; pose: GremlinPose }[]): string {
  const w = Math.max(24, 4 + heads.length * 18)
  const drawn = heads
    .map(
      ({ char, pose }, i) =>
        `<g transform="translate(${3 + i * 18} 1.2) scale(.3)"><defs>${char.defs}</defs>${char.flat}${char.faces[pose]}</g>`,
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 24" width="${w}" height="24">${drawn}</svg>`
}

// ===========================================================================
// What each row says
// ===========================================================================

const isLive = (r: Row): boolean => r.level !== 'done' && r.level !== 'failed'

/** The activity, in words that stay put between ticks (the floor's hover card). */
function actOf(r: Row): string {
  switch (r.pose) {
    case 'done': return 'Done'
    case 'failed': return 'Failed'
    case 'stuck': return 'Looks stuck'
    case 'quiet': return 'Quiet'
    case 'wait': return 'Waiting'
    case 'think': return 'Thinking'
    case 'empty': return 'Free seat'
    case 'work': return r.kind === 'tool' ? `Using ${toolName(r.tool)}` : r.kind ? KIND[r.kind].label : 'Working'
  }
}

/** The status line of a seat, with its glyph and the theme color the pane draws it in. */
function statusOf(r: Row): { text: string; glyph: string; color: string; svg: string } {
  const accent = charOf(r).dark
  switch (r.pose) {
    case 'done': return { text: 'Done', glyph: '✓', color: 'success', svg: '#46b07a' }
    case 'failed': return { text: 'Failed', glyph: '✕', color: 'error', svg: '#e5484d' }
    case 'stuck': return { text: 'Looks stuck', glyph: '▲', color: 'error', svg: '#e5484d' }
    case 'quiet': return { text: `Quiet for ${dur(r.idleMs)}`, glyph: '●', color: 'warning', svg: '#e0a030' }
    case 'wait': return { text: r.status === 'idle' ? 'Idle' : 'Waiting', glyph: '●', color: 'inactive', svg: '#8a877f' }
    default: return { text: actOf(r), glyph: '●', color: accent, svg: accent }
  }
}

function stuckWhy(r: Row, now: number): string {
  return r.isToolRunning
    ? `one ${toolName(r.tool)} call has run ${dur(now - r.toolStartedAt)}`
    : `no activity for ${dur(r.idleMs)}`
}

/** The session's own gremlin: always at a desk, so the floor is never empty. */
function mainRow(): Row {
  return {
    id: 'main', title: 'Claude (main session)', type: 'main', status: 'idle', label: '',
    startTime: 0, endedAt: 0, tool: '', detail: '', isToolRunning: false, toolStartedAt: 0,
    toolCount: 0, tokens: 0, idleMs: 0, level: 'ok', pose: 'wait', screen: 'idle', kind: '',
    counts: {}, desk: 0, character: 0, recent: false, leaving: false,
  }
}

/** Rows to draw: the helpers, or the main gremlin alone when none are seated. */
const seatedRows = (rows: Row[]): Row[] => {
  const s = rows.filter(r => r.desk >= 0)
  return s.length ? s : [mainRow()]
}

function floorDesks(rows: Row[]): (FloorDesk | null)[] {
  const seated = seatedRows(rows)
  const n = Math.max(4, ...seated.map(r => r.desk + 1))
  const { W, D } = floorShape(n)
  const desks: (FloorDesk | null)[] = Array.from({ length: W * D }, () => null)
  for (const r of seated) {
    const st = statusOf(r)
    desks[r.desk] = {
      n: r.desk + 1,
      pose: r.pose,
      screen: r.screen,
      char: charOf(r),
      title: r.title,
      act: actOf(r),
      actColor: st.svg,
      detail: r.level === 'done' || r.level === 'failed' ? '' : r.detail,
      type: r.type,
      leaving: r.leaving,
    }
  }
  return desks
}

function summaryOf(rows: Row[]): { text: string; stuck: number; live: number } {
  const live = rows.filter(isLive)
  const stuck = live.filter(r => r.level === 'stuck').length
  const waiting = live.filter(r => r.pose === 'wait').length
  const slow = live.filter(r => r.level === 'slow').length
  const working = live.length - stuck - waiting - slow
  const done = rows.length - live.length
  return {
    text:
      `${working} working` +
      (waiting ? ` · ${waiting} waiting` : '') +
      (slow ? ` · ${slow} quiet` : '') +
      (stuck ? ` · ${stuck} stuck` : '') +
      ` · ${done} done`,
    stuck,
    live: live.length,
  }
}

async function setView($: Dollar, v: View): Promise<void> {
  await update($, viewAtom, () => v)
  await Promise.resolve($.store.set('view', v)).catch(quiet)
}

const openTranscript = ($: Dollar, id: string) => () => Promise.resolve($.ui.view({ agentId: id })).catch(quiet)

// ===========================================================================
// The views
// ===========================================================================

function viewToggle(els: Core, $: Dollar, current: View) {
  const { Box, Text, Button } = els
  const names: Record<View, string> = { floor: 'Floor', desks: 'Desks', list: 'List' }
  return (
    <Box flexDirection="row" gap={1}>
      {VIEWS.map(v => (
        <Button key={`show-${v}`} plain onPress={() => setView($, v)}>
          <Text weight={v === current ? 'semibold' : 'regular'} dimColor={v !== current} underline={v === current}>
            {names[v]}
          </Text>
        </Button>
      ))}
    </Box>
  )
}

function header(els: Core, $: Dollar, rows: Row[], current: View) {
  const { Box, Text } = els
  const sum = summaryOf(rows)
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Text color={sum.stuck ? 'error' : undefined} weight="semibold">
          {sum.text}
        </Text>
        {viewToggle(els, $, current)}
      </Box>
      <Text dimColor>
        quiet after {dur(SLOW_MS)} · stuck after {dur(STUCK_MS)}
      </Text>
    </Box>
  )
}

function finishedBlock(els: Core, rows: Row[], cols: number) {
  const { Box, Text } = els
  const done = rows.filter(r => !isLive(r) && r.desk < 0).slice(0, KEEP_DONE)
  if (!done.length) return null
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text dimColor weight="semibold">
        Finished
      </Text>
      {done.map(r => (
        <Text dimColor={r.level === 'done'} color={r.level === 'failed' ? 'error' : undefined}>
          {r.level === 'failed' ? '✕' : '✓'} {short(r.title, cols - 14)}
          {r.endedAt ? `  ${dur(r.endedAt - r.startTime)}` : ''}
        </Text>
      ))}
    </Box>
  )
}

/** One line group per desk, under the floor: the live timers and warnings. */
function rosterRow(els: Core, $: Dollar, r: Row, now: number, cols: number) {
  const { Box, Text, Button } = els
  const st = statusOf(r)
  const ended = !isLive(r)
  const ran = ended ? dur(r.endedAt - r.startTime) : dur(now - r.startTime)
  const sub = ended
    ? [`ran ${ran}`, countsText(r.counts)].filter(Boolean).join(' · ')
    : [r.detail, countsText(r.counts), r.type].filter(Boolean).join(' · ')
  return (
    <Box key={`row-${r.id}`} flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text wrap="end">
          <Text color={charOf(r).dark} weight="bold">
            {String(r.desk + 1).padStart(2, ' ')}
          </Text>
          {'  '}
          <Text color={st.color} weight="semibold">
            {st.glyph} {st.text}
          </Text>
        </Text>
        <Text dimColor tabular>
          {ran}
        </Text>
      </Box>
      <Box flexDirection="column" paddingLeft={4}>
        <Text weight="semibold" maxLines={2}>
          {r.title}
        </Text>
        {sub ? (
          <Text dimColor wrap="end">
            {short(sub, Math.max(20, cols * 2))}
          </Text>
        ) : null}
        {r.level === 'stuck' ? <Text color="error">⚠ {stuckWhy(r, now)}</Text> : null}
        <Button key={`view-${r.id}`} plain onPress={openTranscript($, r.id)}>
          <Text dimColor>open transcript →</Text>
        </Button>
      </Box>
    </Box>
  )
}

function floorView(els: Art, $: Dollar, b: Board, cols: number) {
  const { Box, Text, Svg } = els
  const seated = b.rows.filter(r => r.desk >= 0).sort((x, y) => x.desk - y.desk)
  const sum = summaryOf(b.rows)
  // Textured gremlins while the drawing fits the app's cap; flat ones on a
  // floor so crowded that it would not.
  const desks = floorDesks(b.rows)
  let floor = floorSvg(desks, true)
  if (floor.source.length > SVG_BUDGET) floor = floorSvg(desks, false)
  // As wide as the pane (one column over, which the app caps at the pane's
  // width), as tall as that width needs: the pane redraws it when resized.
  const across = cols * CH_PX
  return (
    <Box flexDirection="column">
      {header(els, $, b.rows, 'floor')}
      <Box key="floor" marginTop={1}>
        <Svg
          source={floor.source}
          alt={`Office floor with ${seated.length} agents at their desks: ${sum.text}`}
          width={Math.min(4096, Math.round(across + CH_PX))}
          height={Math.min(4096, Math.round((across * floor.vbH) / floor.vbW))}
          isInteractive
        />
      </Box>
      <Box flexDirection="column" gap={1} marginTop={1}>
        {seated.length === 0 ? (
          <Text dimColor>No helpers running. Your main gremlin holds the desk; helpers get their own desks as they start.</Text>
        ) : null}
        {seated.map(r => rosterRow(els, $, r, b.at, cols))}
      </Box>
      {finishedBlock(els, b.rows, cols)}
    </Box>
  )
}

function deskCard(els: Art, $: Dollar, r: Row | null, now: number, k: number, width: string) {
  const { Box, Text, Button, Svg } = els
  if (!r) {
    return (
      <Box key={`free-${k}`} flexDirection="column" width={width} flexShrink={1} borderStyle="dashed" borderDimColor paddingX={1}>
        <Svg source={seatSvg('empty', 'off', null)} alt="A free desk" />
        <Text dimColor>Free seat</Text>
      </Box>
    )
  }
  const st = statusOf(r)
  const ended = !isLive(r)
  const animated = !isStill(r.pose)
  const art = seatSvg(r.pose, r.screen, charOf(r))
  const border = r.level === 'stuck' ? 'error' : r.level === 'slow' ? 'warning' : undefined
  return (
    <Box key={`card-${r.id}`} flexDirection="column" width={width} flexShrink={1} borderStyle="round" borderColor={border} paddingX={1}>
      {animated ? <Svg source={art} alt={`${r.title}: ${st.text}`} isInteractive /> : <Svg source={art} alt={`${r.title}: ${st.text}`} />}
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text color={st.color} weight="semibold" wrap="end">
          {st.glyph} {st.text}
        </Text>
        <Text dimColor tabular>
          {ended ? dur(r.endedAt - r.startTime) : dur(now - r.startTime)}
        </Text>
      </Box>
      <Text weight="semibold" maxLines={2}>
        {r.title}
      </Text>
      {r.detail && !ended ? (
        <Text dimColor wrap="end">
          {r.detail}
        </Text>
      ) : null}
      {countsText(r.counts) ? (
        <Text dimColor wrap="end">
          {countsText(r.counts)}
        </Text>
      ) : null}
      <Text dimColor wrap="end">
        {r.type}
        {r.tokens ? ` · ${tok(r.tokens)} tokens` : ''}
      </Text>
      {r.level === 'stuck' ? <Text color="error">⚠ {stuckWhy(r, now)}</Text> : null}
      {r.id === 'main' ? null : (
        <Button key={`open-${r.id}`} plain onPress={openTranscript($, r.id)}>
          <Text dimColor>open transcript →</Text>
        </Button>
      )}
    </Box>
  )
}

function desksView(els: Art, $: Dollar, b: Board, cols: number) {
  const { Box } = els
  const seated = seatedRows(b.rows).sort((x, y) => x.desk - y.desk)
  const perRow = cols >= 44 ? 2 : 1
  const cells: (Row | null)[] = [...seated]
  const want = Math.max(2, Math.ceil(cells.length / perRow) * perRow)
  while (cells.length < want) cells.push(null)
  const width = perRow === 2 ? '50%' : '100%'
  const lines: (Row | null)[][] = []
  for (let i = 0; i < cells.length; i += perRow) lines.push(cells.slice(i, i + perRow))
  return (
    <Box flexDirection="column">
      {header(els, $, b.rows, 'desks')}
      <Box flexDirection="column" gap={1} marginTop={1}>
        {lines.map((line, li) => (
          <Box key={`line-${li}`} flexDirection="row" gap={1}>
            {line.map((r, i) => deskCard(els, $, r, b.at, li * perRow + i, width))}
          </Box>
        ))}
      </Box>
      {finishedBlock(els, b.rows, cols)}
    </Box>
  )
}

/** Today's text view, as it was (versions/v1-list), with the view switch on top. */
function listView(els: Core, $: Dollar, b: Board, cols: number, canDraw: boolean) {
  const { Box, Text, Button } = els
  const { at, rows } = b
  const now = at

  const live = rows.filter(r => r.level !== 'done' && r.level !== 'failed')
  const done = rows.filter(r => r.level === 'done' || r.level === 'failed').slice(0, KEEP_DONE)
  const stuck = live.filter(r => r.level === 'stuck').length
  const slow = live.filter(r => r.level === 'slow').length

  const summary =
    `${live.length} running` +
    (stuck ? ` · ${stuck} stuck` : '') +
    (slow ? ` · ${slow} quiet` : '') +
    ` · ${done.length} done`

  const dot: Record<Row['level'], { glyph: string; color: string }> = {
    ok: { glyph: '●', color: 'success' },
    slow: { glyph: '●', color: 'warning' },
    stuck: { glyph: '▲', color: 'error' },
    done: { glyph: '✓', color: 'inactive' },
    failed: { glyph: '✕', color: 'error' },
  }

  const liveRow = (r: Row) => {
    const tool = r.tool ? toolName(r.tool) : ''
    const doing = r.isToolRunning
      ? `▸ ${tool} ${dur(now - r.toolStartedAt)}`
      : tool
        ? `last: ${tool}`
        : 'thinking'
    const health =
      r.level === 'stuck'
        ? r.isToolRunning
          ? `⚠ looks stuck: one ${tool} call running ${dur(now - r.toolStartedAt)}`
          : `⚠ looks stuck: no activity for ${dur(r.idleMs)}`
        : r.level === 'slow'
          ? `quiet for ${dur(r.idleMs)}`
          : r.status === 'idle' || r.status === 'waiting'
            ? `${r.status}`
            : `active · ${dur(r.idleMs)} ago`
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text>
          <Text color={dot[r.level].color}>{dot[r.level].glyph} </Text>
          <Text weight="semibold">{short(r.title, cols - 12)}</Text>
          <Text dimColor tabular> {dur(now - r.startTime)}</Text>
        </Text>
        <Text dimColor>
          {'  '}
          {r.type}
          {r.toolCount ? ` · ${r.toolCount} tools` : ''}
          {r.tokens ? ` · ${tok(r.tokens)} tokens` : ''}
        </Text>
        <Text color={r.isToolRunning ? 'suggestion' : undefined} dimColor={!r.isToolRunning}>
          {'  '}
          {short(`${doing}${r.detail ? `  ${r.detail}` : ''}`, cols - 2)}
        </Text>
        {r.label ? (
          <Text dimColor maxLines={2}>
            {'  '}
            {r.label}
          </Text>
        ) : null}
        <Text color={r.level === 'ok' ? 'inactive' : dot[r.level].color}>
          {'  '}
          {health}
        </Text>
        <Button key={`view-${r.id}`} plain onPress={openTranscript($, r.id)}>
          {'  '}open transcript →
        </Button>
      </Box>
    )
  }

  const doneRow = (r: Row) => (
    <Text dimColor={r.level === 'done'} color={r.level === 'failed' ? 'error' : undefined}>
      {dot[r.level].glyph} {short(r.title, cols - 14)}
      {r.endedAt ? `  ${dur(r.endedAt - r.startTime)}` : ''}
    </Text>
  )

  return (
    <Box flexDirection="column">
      {canDraw ? (
        <Box flexDirection="row" justifyContent="flex-end">
          {viewToggle(els, $, 'list')}
        </Box>
      ) : null}
      <Text color={stuck ? 'error' : undefined} weight="semibold">
        {summary}
      </Text>
      <Text dimColor>
        quiet after {dur(SLOW_MS)} · stuck after {dur(STUCK_MS)}
      </Text>
      <Box flexDirection="column" marginTop={1} overflowY="scroll">
        {rows.length === 0 && <Text dimColor>No agents yet. They show up here as soon as one starts.</Text>}
        {live.map(liveRow)}
        {done.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor weight="semibold">
              Finished
            </Text>
            {done.map(doneRow)}
          </Box>
        )}
      </Box>
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'agent-monitor',
      description: 'Open the Agent Monitor pane: your subagents at their desks, live, with stuck warnings',
    })
    try {
      const stored = await $.store.get('view')
      if (isView(stored)) await update($, viewAtom, () => stored)
    } catch {
      // keep the default view
    }
    void Promise.resolve($.ui.open({ id: PANE, title: TITLE })).catch(quiet)
    $.clock.every(TICK_MS, () => {
      void refresh($).catch(quiet)
    })
    return next(e)
  })

  on('command.run', { command: 'agent-monitor' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)
    return { text: 'Agent Monitor opened.' }
  })

  // A new agent: make sure the pane is up.
  // The monitor only watches: neither hook below may ever stop an agent, so
  // each calls next(e) exactly once and swallows its own bookkeeping errors.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    void Promise.resolve($.ui.open({ id: PANE, title: TITLE })).catch(quiet)
    return started
  })

  // Every tool call made inside a subagent: what it is doing right now.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (!id) return next(e)

    try {
      const now = await $.clock.now()
      const input = e as unknown as Record<string, unknown>
      const detail = describe(input)
      const kind = kindOf(e.tool, input)
      await update($, activity, map => {
        const prev = map[id] ?? blank(now)
        const show = !prev.shownKind || now - prev.shownAt >= STICKY_MS
        return {
          ...map,
          [id]: {
            ...prev,
            tool: e.tool,
            detail,
            running: prev.running + 1,
            toolStartedAt: now,
            lastActivityAt: now,
            toolCount: prev.toolCount + 1,
            kind,
            counts: { ...prev.counts, [kind]: (prev.counts[kind] ?? 0) + 1 },
            shownKind: show ? kind : prev.shownKind,
            shownAt: show ? now : prev.shownAt,
          },
        }
      })
    } catch {
      // bookkeeping only
    }
    try {
      return await next(e)
    } finally {
      try {
        const end = await $.clock.now()
        await update($, activity, map => {
          const prev = map[id]
          if (!prev) return map
          return {
            ...map,
            [id]: { ...prev, running: Math.max(0, prev.running - 1), lastActivityAt: end },
          }
        })
      } catch {
        // bookkeeping only
      }
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const b = await read($, board)
    const view = await read($, viewAtom)
    const props = e.props as { bodyColumns?: number; placement?: string }
    const cols = Math.max(24, props.bodyColumns ?? 48)
    // The terminal draws no pictures: it keeps the text list.
    const canDraw = e.surface !== 'terminal' && 'Svg' in table
    const core = table as unknown as Core

    // Minimized: one glance line, with the gremlins' heads where pictures draw.
    if (props.placement === 'widget') {
      const { Box, Text } = core
      const sum = summaryOf(b.rows)
      const live = b.rows.filter(isLive)
      const heads = live.map(r => ({
        char: charOf(r),
        pose: (r.level === 'stuck' ? 'stuck' : r.level === 'slow' ? 'quiet' : r.pose === 'wait' ? 'wait' : 'work') as GremlinPose,
      }))
      const { Svg } = table as unknown as Art
      return (
        <Box flexDirection="row" alignItems="center" gap={1}>
          {canDraw && heads.length ? <Svg source={headsSvg(heads)} alt={`${live.length} agents`} /> : null}
          <Text color={sum.stuck ? 'error' : live.length ? 'success' : 'inactive'} weight="semibold">
            {sum.stuck ? '⚠ ' : canDraw && heads.length ? '' : live.length ? '● ' : '○ '}
            {sum.text}
          </Text>
        </Box>
      )
    }

    if (canDraw && view === 'floor') return floorView(table as unknown as Art, $, b, cols)
    if (canDraw && view === 'desks') return desksView(table as unknown as Art, $, b, cols)
    return listView(core, $, b, cols, canDraw)
  })
}
