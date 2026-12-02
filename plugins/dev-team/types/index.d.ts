export type Role = 'architect' | 'engineer' | 'reviewer' | 'qa' | 'other'

export type Tone = 'good' | 'bad' | 'neutral'

export type TeamAgent = {
  id: string
  role: Role
  description: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  durationMs: number
  toolCalls: number
  lastActivity?: string
  tokens: number
  outcome?: string
  tone?: Tone
  brief?: string
  report?: string
}

export type PlanProgress = { file: string; done: number; total: number }

// `.dev-team/ticket.json`, written by the Lead in a `/dev-team:ticket` session.
export type TicketInfo = {
  key: string
  title?: string
  url?: string
  branch?: string
  phase?: string
  note?: string
  /** The open question for the user while `phase` is `awaiting-approval` or `blocked`. */
  question?: string
  /** The file whose task checkboxes track progress, relative to the repository root. */
  plan?: string
}

// One ticket's row on the board, shared between sessions as a file under
// ~/.claude/dev-team/board/. Written by the ticket's session, or with phase
// `queued` by whoever plans to start it later.
export type BoardEntry = TicketInfo & {
  cwd: string
  /** The repository's name, also for a worktree of it. */
  project?: string
  /** The worktree folder name when the session runs in one. */
  worktree?: string
  /** What running agents do now, one line each: `engineer: Bash: npm test`. */
  activity?: string[]
  /** Hidden from the board by the person. */
  hidden?: boolean
  updatedAt: number
  runs: number
  running: number
  fixRounds: number
  tokens: number
  planDone: number
  planTotal: number
}

declare module 'claude-code' {
  interface PluginState {
    'dev-team': {
      agents: Shaped<TeamAgent[]>
      selected: string | null
      plan: Shaped<PlanProgress | null>
      ticket: Shaped<TicketInfo | null>
      board: Shaped<BoardEntry[]>
    }
  }
}
