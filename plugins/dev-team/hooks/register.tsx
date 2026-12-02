import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { BoardEntry, PlanProgress, Role, TeamAgent, TicketInfo, Tone } from '../types'

// Two panes:
// - "Dev Team": a live view of what the Lead's team does in this session.
// - "Dev Team board": every ticket session on this machine, one row each.
//   Ticket sessions share their row as a file under ~/.claude/dev-team/board/.

const PANE = 'dev-team'
const TITLE = 'Dev Team'
const BOARD_PANE = 'dev-team-board'
const BOARD_TITLE = 'Dev Team board'
const PLANS_DIR = '.dev-team/plans'
const TICKET_FILE = '.dev-team/ticket.json'
const AGENT_PREFIX = 'dev-team:'
const BOARD_REFRESH_MS = 5_000
const BOARD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

// Bump a tag when the stored shape changes: older values then read as `initial`.
const agents = atom({ plugin: 'dev-team', key: 'agents' } as const, [] as TeamAgent[], { shape: 'agents-1' })
const plan = atom({ plugin: 'dev-team', key: 'plan' } as const, null as PlanProgress | null, { shape: 'plan-1' })
const ticket = atom({ plugin: 'dev-team', key: 'ticket' } as const, null as TicketInfo | null, { shape: 'ticket-1' })
const board = atom({ plugin: 'dev-team', key: 'board' } as const, [] as BoardEntry[], { shape: 'board-1' })
const selected = atom({ plugin: 'dev-team', key: 'selected' } as const, null as string | null)

const ROLE_COLOR: Record<Role, string> = {
  architect: 'suggestion',
  engineer: 'success',
  reviewer: 'warning',
  qa: 'claude',
  other: 'subtle',
}

const TONE_COLOR: Record<Tone, string> = { good: 'success', bad: 'error', neutral: 'subtle' }

const PHASE_COLOR: Record<string, string> = {
  'awaiting-approval': 'warning',
  blocked: 'error',
  done: 'success',
}

// Module state: a hot reload starts it over, which is fine for a timer handle.
let boardTimer: { cancel: () => void } | undefined
// When this session last published its board row; tool calls republish at most this often.
let lastSync = 0
const ACTIVITY_SYNC_MS = 5_000

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'team', description: 'Show what the dev-team agents do in this session' })
    await $.command.register({ name: 'board', description: 'Show all dev-team ticket sessions on this machine' })
    return next(e)
  })

  on('command.run', { command: 'team' }, async $ => {
    await syncTicket($)
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: 'Dev Team pane opened.' }
  })

  on('command.run', { command: 'board' }, async $ => {
    await syncTicket($)
    await refreshBoard($)
    boardTimer?.cancel()
    boardTimer = $.clock.every(BOARD_REFRESH_MS, () => refreshBoard($).catch(() => undefined))
    await $.ui.open({ id: BOARD_PANE, title: BOARD_TITLE, focus: true })
    return { text: 'Dev Team board opened.' }
  })

  // A subagent run starts: register it when it is one of ours.
  on('turn.start', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) return ran
    try {
      await onAgentStart($, e.agentId, e.text)
    } catch {
      // The panes are a view: never let them disturb the run.
    }
    return ran
  })

  // Count the tool calls of each tracked run and show its latest action.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id !== undefined) {
      try {
        const activity = describeCall(e as unknown as Record<string, unknown>)
        await update($, agents, list =>
          list.some(a => a.id === id)
            ? list.map(a => (a.id === id ? { ...a, toolCalls: a.toolCalls + 1, lastActivity: activity } : a))
            : list,
        )
        // Keep the board's live activity fresh without writing on every call.
        if (Date.now() - lastSync > ACTIVITY_SYNC_MS) await syncTicket($)
      } catch {
        // ignore
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A run ends: store duration, tokens, the report and its verdict.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    try {
      if (e.agentId !== undefined) {
        const id = e.agentId
        const usage = e.usage
        const tokens = usage
          ? usage.input_tokens + usage.output_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
          : 0
        await update($, agents, list =>
          list.map(a => {
            if (a.id !== id) return a
            const { outcome, tone } = parseOutcome(a.role, e.answer)
            return {
              ...a,
              status: e.reason === 'answer' ? 'done' : 'failed',
              durationMs: a.durationMs + e.durationMs,
              tokens: a.tokens + tokens,
              report: clip(e.answer, 4000),
              outcome: e.reason === 'answer' ? outcome : e.reason,
              tone: e.reason === 'answer' ? tone : 'bad',
            }
          }),
        )
      }
      // The Lead ticks tasks and moves phases on the main loop: sync after every turn.
      await syncTicket($)
    } catch {
      // ignore
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Progress } = $.ui.resolve(e)
    const list = await read($, agents)
    const progress = await read($, plan)
    const info = await read($, ticket)
    const current = await read($, selected)
    const width = Math.max(20, e.props.bodyColumns ?? e.viewport?.columns ?? 60)
    const now = Date.now()

    const running = list.filter(a => a.status === 'running').length
    const fixRounds = list.filter(a => a.role === 'reviewer' && a.tone === 'bad').length
    const tokens = list.reduce((sum, a) => sum + a.tokens, 0)
    const chosen = list.find(a => a.id === current)

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          {info && (
            <Text bold>
              {info.key}
              {info.title ? ` · ${clip(info.title, Math.max(10, width - 30))}` : ''}
              {info.phase ? <Text color={PHASE_COLOR[info.phase] ?? 'suggestion'}> · {info.phase}</Text> : ''}
            </Text>
          )}
          <Text bold={!info}>
            {list.length} runs · {running} running · {fixRounds} fix rounds · {formatTokens(tokens)} tokens
          </Text>
          {progress ? (
            <Progress
              label={`Plan ${progress.done}/${progress.total} tasks · ${progress.file}`}
              value={progress.total === 0 ? 0 : progress.done / progress.total}
            />
          ) : (
            <Text dimColor>No plan file yet.</Text>
          )}
        </Box>

        <Box flexDirection="column">
          {list.length === 0 && <Text dimColor>No team activity yet. The Lead's agents appear here as they start.</Text>}
          {list.map((a, index) => (
            <Button key={a.id} plain onPress={() => update($, selected, s => (s === a.id ? null : a.id))}>
              <Text color={a.status === 'running' ? 'claude' : a.tone ? TONE_COLOR[a.tone] : 'subtle'}>
                {statusMark(a)}{' '}
              </Text>
              <Text dimColor>{String(index + 1).padStart(2, ' ')} </Text>
              <Text color={ROLE_COLOR[a.role]} bold>
                {a.role.padEnd(9, ' ')}
              </Text>
              <Text>{clip(a.description, Math.max(10, width - 48))} </Text>
              <Text dimColor>
                {formatDuration(a.status === 'running' ? now - a.startedAt : a.durationMs)} · {a.toolCalls} tools ·{' '}
                {formatTokens(a.tokens)}
              </Text>
              {a.outcome ? <Text color={a.tone ? TONE_COLOR[a.tone] : 'subtle'}> {a.outcome}</Text> : ''}
            </Button>
          ))}
        </Box>

        {chosen && (
          <Box flexDirection="column">
            <Text bold>
              {chosen.role}: {chosen.description}
            </Text>
            {chosen.status === 'running' && chosen.lastActivity && <Text dimColor>Now: {chosen.lastActivity}</Text>}
            <Text color="suggestion">Brief</Text>
            <Text dimColor>{chosen.brief ? clip(chosen.brief, 1500) : '(not captured)'}</Text>
            <Text color="suggestion">Report</Text>
            <Text dimColor>{chosen.report ? clip(chosen.report, 2500) : '(still running)'}</Text>
          </Box>
        )}

        {!chosen && running > 0 && (
          <Box flexDirection="column">
            {list
              .filter(a => a.status === 'running' && a.lastActivity)
              .map(a => (
                <Text dimColor>
                  {a.role}: {clip(a.lastActivity ?? '', width - 12)}
                </Text>
              ))}
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: BOARD_PANE }, async ($, e) => {
    const { Box, Text, Button, Progress } = $.ui.resolve(e)
    const entries = await read($, board)
    const width = Math.max(30, e.props.bodyColumns ?? e.viewport?.columns ?? 60)
    const now = Date.now()
    // Side by side like a Trello board when the pane is wide enough, stacked otherwise.
    const isWide = width >= WIDE_BOARD_COLUMNS
    const cardWidth = isWide ? Math.floor((width - 3 * COLUMN_GAP) / COLUMNS.length) : width
    const projects = [...new Set(entries.map(projectOf))].sort()
    const count = (c: Column) => entries.filter(t => columnOf(t) === c).length

    const card = (t: BoardEntry) => {
      const column = columnOf(t)
      const quiet = isQuiet(t, now)
      const inner = cardWidth - 4
      const color = quiet ? 'subtle' : COLUMN_COLOR[column]
      const where = t.worktree ?? t.branch
      return (
        <Box
          key={`card-${entryName(t)}`}
          flexDirection="column"
          borderStyle="round"
          borderColor={color}
          borderDimColor={quiet || column === 'done'}
          paddingX={1}
          width={cardWidth}
        >
          <Box flexDirection="row" justifyContent="space-between">
            <Text bold color={color}>
              {t.key}
            </Text>
            <Text dimColor>{formatAge(now - t.updatedAt)}</Text>
          </Box>
          <Text dimColor={column === 'done'}>{clip(t.title ?? '', inner * 2)}</Text>
          {column !== 'done' && t.phase && column !== 'queued' && (
            <Text color={PHASE_COLOR[t.phase] ?? 'suggestion'}>{t.phase}</Text>
          )}
          {column === 'waiting' && t.question && (
            <Text color="warning" bold>
              ? {clip(t.question, inner * 4)}
            </Text>
          )}
          {column !== 'done' && t.note && !(column === 'waiting' && t.question) && (
            <Text color={column === 'waiting' && !quiet ? 'warning' : undefined} dimColor={column !== 'waiting'}>
              {clip(t.note, inner * 3)}
            </Text>
          )}
          {column !== 'queued' && column !== 'done' && t.planTotal > 0 && (
            <Progress label={`${t.planDone}/${t.planTotal} tasks`} value={t.planDone / t.planTotal} />
          )}
          {column === 'active' &&
            (t.activity ?? []).map(line => <Text dimColor>● {clip(line, inner - 2)}</Text>)}
          {column !== 'queued' && (
            <Text dimColor>
              {t.runs} runs · {t.fixRounds} fixes · {formatTokens(t.tokens)}
              {where && isWide ? '' : where ? ` · ${clip(where, 24)}` : ''}
            </Text>
          )}
          {quiet && <Text color="warning">No activity for {formatAge(now - t.updatedAt).replace(' ago', '')}</Text>}
          {(quiet || column === 'done') && (
            <Button key={`hide-${entryName(t)}`} plain dimColor onPress={() => hideEntry($, t)}>
              hide
            </Button>
          )}
        </Box>
      )
    }

    const columnView = (column: Column, items: BoardEntry[]) => (
      <Box key={`col-${column}`} flexDirection="column" gap={isWide ? 0 : 0} width={isWide ? cardWidth : width}>
        <Text bold color={COLUMN_COLOR[column]}>
          {COLUMN_LABEL[column]} <Text dimColor>{items.length}</Text>
        </Text>
        {items.length === 0 && isWide && <Text dimColor>—</Text>}
        {items.map(card)}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        <Text>
          <Text bold color="warning">{count('waiting')} need you</Text>
          <Text dimColor>
            {' '}· {count('active')} in progress · {count('queued')} in backlog · {count('done')} done
          </Text>
        </Text>
        {entries.length === 0 && <Text dimColor>No tickets yet. Start one with /dev-team:ticket KEY.</Text>}
        {projects.map(project => {
          const mine = entries.filter(t => projectOf(t) === project)
          return (
            <Box key={`project-${project}`} flexDirection="column" gap={1}>
              {projects.length > 1 && <Text bold>▍{project}</Text>}
              <Box flexDirection={isWide ? 'row' : 'column'} gap={isWide ? COLUMN_GAP : 1}>
                {COLUMNS.filter(c => isWide || mine.some(t => columnOf(t) === c)).map(c =>
                  columnView(
                    c,
                    mine.filter(t => columnOf(t) === c),
                  ),
                )}
              </Box>
            </Box>
          )
        })}
      </Box>
    )
  })
}

type Column = 'queued' | 'active' | 'waiting' | 'done'

// Left to right, as work flows.
const COLUMNS: Column[] = ['queued', 'active', 'waiting', 'done']
const COLUMN_LABEL: Record<Column, string> = {
  queued: 'Backlog',
  active: 'In progress',
  waiting: 'Needs you',
  done: 'Done',
}
const COLUMN_COLOR: Record<Column, string> = {
  queued: 'subtle',
  active: 'suggestion',
  waiting: 'warning',
  done: 'success',
}

const WIDE_BOARD_COLUMNS = 100
const COLUMN_GAP = 1
const QUIET_AFTER_MS = 6 * 60 * 60 * 1000

function columnOf(t: BoardEntry): Column {
  if (t.phase === 'done') return 'done'
  if (t.phase === 'queued') return 'queued'
  if (t.phase === 'awaiting-approval' || t.phase === 'blocked') return 'waiting'
  return 'active'
}

function isQuiet(t: BoardEntry, now: number): boolean {
  return columnOf(t) !== 'done' && columnOf(t) !== 'queued' && now - t.updatedAt > QUIET_AFTER_MS
}

function projectOf(t: BoardEntry): string {
  return t.project ?? repoOf(t.cwd).project
}

// A worktree under `<repo>/.claude/worktrees/<name>` belongs to `<repo>`.
function repoOf(cwd: string): { project: string; worktree?: string } {
  const match = /^(.*)\/\.claude\/worktrees\/([^/]+)/.exec(cwd)
  const root = match ? match[1]! : cwd
  return { project: root.split('/').filter(Boolean).at(-1) ?? root, worktree: match?.[2] }
}

function entryName(t: Pick<BoardEntry, 'key' | 'cwd' | 'project'>): string {
  return safeName(`${projectOf(t as BoardEntry)}__${t.key}`)
}

async function hideEntry($: Api, t: BoardEntry): Promise<void> {
  const dir = await boardDir($)
  if (!dir) return
  await $.fs.write(`${dir}/${entryName(t)}.json`, `${JSON.stringify({ ...t, hidden: true }, null, 2)}\n`)
  // Older versions named the file after the key alone.
  const legacy = `${dir}/${safeName(t.key)}.json`
  if (await $.fs.exists(legacy)) await $.fs.write(legacy, `${JSON.stringify({ ...t, hidden: true }, null, 2)}\n`)
  await refreshBoard($)
}

type Api = Parameters<Parameters<Register>[0]>[2] extends (...args: infer A) => unknown ? A[0] : never

async function onAgentStart($: Api, id: string, prompt: string): Promise<void> {
  const known = (await read($, agents)).find(a => a.id === id)
  if (known) {
    // A resumed run (SendMessage): running again, keep its history.
    await update($, agents, list =>
      list.map(a => (a.id === id ? { ...a, status: 'running', startedAt: Date.now() - a.durationMs } : a)),
    )
    return
  }

  const info = (await $.agent.list()).find(a => a.id === id)
  if (!info || !info.type.startsWith(AGENT_PREFIX)) return

  const agent: TeamAgent = {
    id,
    role: toRole(info.type),
    description: info.description,
    status: 'running',
    startedAt: Date.now(),
    durationMs: 0,
    toolCalls: 0,
    tokens: 0,
    brief: prompt ? clip(prompt, 4000) : undefined,
  }
  const isFirst = (await read($, agents)).length === 0
  await update($, agents, list => [...list, agent].slice(-100))
  await syncTicket($)
  if (isFirst) await $.ui.open({ id: PANE, title: TITLE })
}

// Read the plan and ticket files of this session and publish its board row.
async function syncTicket($: Api): Promise<void> {
  if (!(await $.fs.exists(TICKET_FILE))) {
    await refreshPlan($)
    return
  }
  const parsed = JSON.parse(String(await $.fs.read(TICKET_FILE))) as Partial<TicketInfo>
  await refreshPlan($, str(parsed.plan))
  if (typeof parsed.key !== 'string' || parsed.key.length === 0) return
  const info: TicketInfo = {
    key: parsed.key,
    title: str(parsed.title),
    url: str(parsed.url),
    branch: str(parsed.branch),
    phase: str(parsed.phase),
    note: str(parsed.note),
    question: str(parsed.question),
    plan: str(parsed.plan),
  }
  await update($, ticket, () => info)

  const dir = await boardDir($)
  if (!dir) return
  const list = await read($, agents)
  const progress = await read($, plan)
  const cwd = await $.session.root()
  const { project, worktree } = repoOf(cwd)
  const entry: BoardEntry = {
    ...info,
    cwd,
    project,
    worktree,
    activity: list
      .filter(a => a.status === 'running')
      .map(a => `${a.role}: ${a.lastActivity ?? a.description}`)
      .slice(0, 4),
    updatedAt: Date.now(),
    runs: list.length,
    running: list.filter(a => a.status === 'running').length,
    fixRounds: list.filter(a => a.role === 'reviewer' && a.tone === 'bad').length,
    tokens: list.reduce((sum, a) => sum + a.tokens, 0),
    planDone: progress?.done ?? 0,
    planTotal: progress?.total ?? 0,
  }
  lastSync = Date.now()
  await $.fs.write(`${dir}/${entryName(entry)}.json`, `${JSON.stringify(entry, null, 2)}\n`)
}

async function refreshBoard($: Api): Promise<void> {
  const dir = await boardDir($)
  if (!dir || !(await $.fs.exists(dir))) return
  const now = Date.now()
  // One entry per project and key: the newest file wins (a legacy file named
  // after the key alone may sit next to the current one).
  const byName = new Map<string, BoardEntry>()
  for (const file of await $.fs.list(dir)) {
    if (file.kind !== 'file' || !file.name.endsWith('.json')) continue
    try {
      const entry = JSON.parse(String(await $.fs.read(`${dir}/${file.name}`))) as BoardEntry
      if (typeof entry.key !== 'string' || now - entry.updatedAt > BOARD_MAX_AGE_MS) continue
      const name = entryName(entry)
      const known = byName.get(name)
      if (!known || entry.updatedAt > known.updatedAt || (entry.hidden && !known.hidden)) byName.set(name, entry)
    } catch {
      // A file mid-write or hand-edited: skip it this round.
    }
  }
  // Within a column: backlog in key order, quiet cards last, others newest first.
  const entries = [...byName.values()]
    .filter(t => !t.hidden)
    .sort((a, b) =>
      columnOf(a) === 'queued' && columnOf(b) === 'queued'
        ? keyNumber(a.key) - keyNumber(b.key)
        : Number(isQuiet(a, now)) - Number(isQuiet(b, now)) || b.updatedAt - a.updatedAt,
    )
  await update($, board, () => entries)
}

async function boardDir($: Api): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  return home ? `${home}/.claude/dev-team/board` : undefined
}

// The plan whose task checkboxes track progress: the path the ticket names
// (a spec-kit `tasks.md`, say), else the newest file in `.dev-team/plans/`.
async function refreshPlan($: Api, planPath?: string): Promise<void> {
  let path = planPath && (await $.fs.exists(planPath)) ? planPath : undefined
  if (!path) {
    if (!(await $.fs.exists(PLANS_DIR))) return
    const files = (await $.fs.list(PLANS_DIR)).filter(f => f.kind === 'file' && f.name.endsWith('.md'))
    if (files.length === 0) return
    const newest = files.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a))
    path = `${PLANS_DIR}/${newest.name}`
  }
  const text = String(await $.fs.read(path))
  // Matches `- [ ] T1: …`, the bold `- [ ] **T1: …**` and spec-kit's `- [ ] T001 [P] …`.
  const boxes = [...text.matchAll(/^\s*- \[( |x|X)\]\s*\**\s*T\d+/gm)]
  const next: PlanProgress = {
    file: path.split('/').slice(-2).join('/'),
    done: boxes.filter(m => m[1] !== ' ').length,
    total: boxes.length,
  }
  await update($, plan, () => next)
}

function toRole(type: string): Role {
  const name = type.slice(AGENT_PREFIX.length)
  return name === 'architect' || name === 'engineer' || name === 'reviewer' || name === 'qa' ? name : 'other'
}

function parseOutcome(role: Role, answer: string): { outcome?: string; tone?: Tone } {
  const verdict = /Verdict:\s*\**\s*(APPROVED|CHANGES_REQUESTED)/i.exec(answer)?.[1]?.toUpperCase()
  if (verdict) return { outcome: verdict, tone: verdict === 'APPROVED' ? 'good' : 'bad' }

  const status = /Status:\s*\**\s*(DONE|BLOCKED)/i.exec(answer)?.[1]?.toUpperCase()
  if (status) return { outcome: status, tone: status === 'DONE' ? 'good' : 'bad' }

  if (role === 'qa') {
    const pass = (answer.match(/:\s*PASS\b/g) ?? []).length
    const fail = (answer.match(/:\s*FAIL\b/g) ?? []).length
    if (pass + fail > 0) return { outcome: `${pass} pass / ${fail} fail`, tone: fail > 0 ? 'bad' : 'good' }
  }
  if (role === 'architect' && /\.dev-team\/plans\/|plan/i.test(answer)) return { outcome: 'PLAN', tone: 'good' }
  return { outcome: 'DONE', tone: 'neutral' }
}

function describeCall(e: Record<string, unknown>): string {
  const tool = String(e.tool)
  const detail =
    (typeof e.description === 'string' && e.description) ||
    (typeof e.command === 'string' && e.command) ||
    (typeof e.file_path === 'string' && e.file_path.split('/').slice(-2).join('/')) ||
    (typeof e.pattern === 'string' && e.pattern) ||
    ''
  return detail ? `${tool}: ${clip(detail.replace(/\s+/g, ' '), 120)}` : tool
}

function statusMark(a: TeamAgent): string {
  if (a.status === 'running') return '●'
  if (a.status === 'failed') return '✕'
  return a.tone === 'bad' ? '!' : '✓'
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}

function formatAge(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function keyNumber(key: string): number {
  return Number(/(\d+)$/.exec(key)?.[1] ?? 0)
}

function safeName(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, '_')
}
