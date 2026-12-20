/** What a tool call is about, as the floor and desks draw it. */
export type Kind = 'photos' | 'crop' | 'write' | 'read' | 'command' | 'search' | 'web' | 'delegate' | 'tool'

/** What the gremlin at the desk is doing. */
export type Pose = 'work' | 'think' | 'wait' | 'quiet' | 'stuck' | 'done' | 'failed' | 'empty'

/** What its monitor shows. */
export type Screen = Kind | 'think' | 'idle' | 'off' | 'check' | 'cross' | 'frozen'

/** Which drawing the pane shows. */
export type View = 'floor' | 'desks' | 'list'

/** What the monitor has seen one agent do, kept between ticks. */
export type Activity = {
  /** Last tool the agent called (full name). */
  tool: string
  /** One-line summary of that call's input (command, file, query...). */
  detail: string
  /** Tool calls of this agent still running. */
  running: number
  toolStartedAt: number
  /** Last time a tool call started or finished. */
  lastActivityAt: number
  toolCount: number
  /** Token count at the last tick, and when it last changed (the model is writing). */
  tokens: number
  tokensChangedAt: number
  /** When the monitor first saw it finished; 0 while it runs. */
  endedAt: number
  /** The monitor watched it finish (not already finished when first seen). */
  endSeen: boolean
  /** A stuck warning was already raised for the current quiet spell. */
  warned: boolean
  /** Kind of the latest tool call. */
  kind: Kind | ''
  /** Kind the drawing shows: follows `kind` at most once every few seconds. */
  shownKind: Kind | ''
  shownAt: number
  /** Tool calls by kind. */
  counts: Partial<Record<Kind, number>>
  /** Desk index on the floor; -1 when it holds none. */
  desk: number
  /** Which gremlin it is (index into CHARACTERS); -1 before it has a desk. */
  character: number
}

export type Level = 'ok' | 'slow' | 'stuck' | 'done' | 'failed'

/** One agent as the pane draws it, computed each tick. */
export type Row = {
  id: string
  title: string
  type: string
  status: string
  /** The agent's latest progress summary, when it differs from its title. */
  label: string
  startTime: number
  endedAt: number
  tool: string
  detail: string
  isToolRunning: boolean
  toolStartedAt: number
  toolCount: number
  tokens: number
  /** Milliseconds since the last sign of life. */
  idleMs: number
  level: Level
  pose: Pose
  screen: Screen
  /** Kind the drawing shows ('' before the first tool call). */
  kind: Kind | ''
  counts: Partial<Record<Kind, number>>
  /** Desk index; -1 when it holds none. */
  desk: number
  /** Which gremlin draws it: an index into CHARACTERS (hooks/gremlins.ts). */
  character: number
  /** Finished while watched, less than 5 min ago: keeps its desk. */
  recent: boolean
  /** Finished a moment ago: its gremlin walks to the door. */
  leaving: boolean
}

export type Board = { at: number; rows: Row[] }

declare module 'claude-code' {
  interface PluginState {
    'agent-monitor': {
      activity: Shaped<Record<string, Activity>>
      board: Shaped<Board>
      view: Shaped<View>
    }
  }
}
