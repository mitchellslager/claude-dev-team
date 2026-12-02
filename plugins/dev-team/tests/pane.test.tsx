import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'dev-team',
  component: 'Pane',
  requestId: 'dev-team',
  props: {
    title: 'Dev Team',
    isFocused: false,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const REVIEW = `Task: T5
Verdict: CHANGES_REQUESTED
Findings:
- [blocking] src/cli.ts:47: negative id → report invalid id`

test('the pane follows a reviewer run from start to verdict', async ($, on) => {
  on('command.register', () => ({ value: { command: 'team' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({
    value: [{ id: 'a1', type: 'dev-team:reviewer', description: 'Review T5', status: 'running' }] as never,
  }))
  on('fs.exists', () => ({ value: false }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'Review task T5', turnId: 't1', agentId: 'a1' })
  await $.tool.call({ tool: 'Bash', command: 'git diff abc123', description: 'Show task diff', agentId: 'a1' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /1 runs · 1 running/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Show task diff/ })).toBeDefined()
    await ui.unmount()
  }

  await $.turn.complete({
    answer: REVIEW,
    durationMs: 42_000,
    isAborted: false,
    turnId: 't1',
    agentId: 'a1',
    reason: 'answer',
    usage: { model: 'opus', input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500 },
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /CHANGES_REQUESTED/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 fix rounds · 10k tokens/ })).toBeDefined()

  await ui.press({ key: 'a1' })
  expect(await ui.find({ type: 'Text', text: /negative id/ })).toBeDefined()
  await ui.unmount()
})

test('agents outside the team are ignored', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'team' } }))
  on('agent.list', () => ({
    value: [{ id: 'x1', type: 'Explore', description: 'Search', status: 'running' }] as never,
  }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'find things', turnId: 't1', agentId: 'x1' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /No team activity yet/ })).toBeDefined()
  await ui.unmount()
})

const BOARD = { ...PANE, requestId: 'dev-team-board', props: { ...PANE.props, title: 'Dev Team board' } } as const

test('a ticket session publishes its row and the board lists it', async ($, on) => {
  const files = new Map<string, string>([
    ['.dev-team/ticket.json', JSON.stringify({ key: 'DEMO-1', title: 'Sort list newest first', phase: 'awaiting-approval' })],
  ])
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/demo-1' }))
  on('env.get', () => ({ value: '/home/me' }))
  // Relative paths reach the engine resolved against the session's directory.
  const key = (path: string) => [...files.keys()].find(k => path === k || path.endsWith(`/${k}`))
  on('clock.every', () => new Promise<never>(() => undefined))
  on('fs.exists', (_, e) => ({
    value: [...files.keys()].some(k => e.path === k || e.path.endsWith(`/${k}`) || k.startsWith(`${e.path}/`)),
  }))
  on('fs.read', (_, e) => ({ value: files.get(key(e.path) ?? '') ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => ({
    value: [...files.keys()]
      .filter(k => k.startsWith(`${e.path}/`))
      .map(k => ({ name: k.slice(e.path!.length + 1), kind: 'file' as const, size: 1, mtimeMs: 1 })) as never,
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'board', args: '' } as never)

  // The session root '/work/demo-1' is project 'demo-1'.
  expect(files.has('/home/me/.claude/dev-team/board/demo-1__DEMO-1.json')).toBe(true)
  const ui = await $.ui.mount({ ...BOARD, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /1 need you/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Needs you/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Sort list newest first/ })).toBeDefined()
  await ui.unmount()
})

test('the board shows kanban columns per project, wide and narrow, and hides on request', async ($, on) => {
  const now = Date.now()
  const entry = (key: string, phase: string, project: string, extra: object = {}) =>
    JSON.stringify({
      key,
      title: `Title ${key}`,
      phase,
      project,
      cwd: `/work/${project}`,
      updatedAt: now,
      runs: 0,
      running: 0,
      fixRounds: 0,
      tokens: 0,
      planDone: 0,
      planTotal: 0,
      ...extra,
    })
  const files = new Map<string, string>([
    ['/home/me/.claude/dev-team/board/app__LIB-1.json', entry('LIB-1', 'awaiting-approval', 'app', { note: 'Plan ready' }),
    ],
    [
      '/home/me/.claude/dev-team/board/app__LIB-9.json',
      entry('LIB-9', 'blocked', 'app', { note: 'Conflicting AC', question: 'Which limit applies: 3 or 5 active loans?' })],
    ['/home/me/.claude/dev-team/board/app__LIB-2.json', entry('LIB-2', 'build', 'app', { activity: ['engineer: Bash: npm test'] })],
    ['/home/me/.claude/dev-team/board/app__LIB-4.json', entry('LIB-4', 'queued', 'app')],
    ['/home/me/.claude/dev-team/board/app__LIB-11.json', entry('LIB-11', 'done', 'app')],
    ['/home/me/.claude/dev-team/board/demo__DEMO-1.json', entry('DEMO-1', 'awaiting-approval', 'demo', { updatedAt: now - 9 * 60 * 60 * 1000 })],
  ])
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: '/home/me' }))
  on('clock.every', () => new Promise<never>(() => undefined))
  on('fs.exists', (_, e) => ({ value: [...files.keys()].some(k => k === e.path || k.startsWith(`${e.path}/`)) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => ({
    value: [...files.keys()]
      .filter(k => k.startsWith(`${e.path}/`))
      .map(k => ({ name: k.slice(e.path!.length + 1), kind: 'file' as const, size: 1, mtimeMs: 1 })) as never,
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'board', args: '' } as never)

  for (const bodyColumns of [60, 160]) {
    const ui = await $.ui.mount({ ...BOARD, props: { ...BOARD.props, bodyColumns }, surface: 'desktop' })
    for (const text of [
      /3 need you/,
      /Which limit applies: 3 or 5/,
      /Needs you/,
      /In progress/,
      /Backlog/,
      /Done/,
      /engineer: Bash: npm test/,
      /Plan ready/,
      /No activity for 9h/,
      /▍demo/,
    ]) {
      expect(await ui.find({ type: 'Text', text })).toBeDefined()
    }
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BOARD, surface: 'desktop' })
  await ui.press({ key: 'hide-demo__DEMO-1' })
  expect(JSON.parse(files.get('/home/me/.claude/dev-team/board/demo__DEMO-1.json')!).hidden).toBe(true)
  expect(await ui.find({ type: 'Text', text: /No activity for/ })).toBeUndefined()
  await ui.unmount()
})

test('the board counts the tasks of the plan the ticket names, such as a spec-kit tasks.md', async ($, on) => {
  const files = new Map<string, string>([
    [
      '.dev-team/ticket.json',
      JSON.stringify({ key: 'SPEC-1', title: 'Spec-kit ticket', phase: 'build', plan: 'specs/001-search/tasks.md' }),
    ],
    ['specs/001-search/tasks.md', '- [x] T001 [P] Set up module\n- [x] T002 Add model\n- [ ] T003 [P] Add endpoint\n'],
  ])
  const key = (path: string) => [...files.keys()].find(k => path === k || path.endsWith(`/${k}`))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/work/spec-app' }))
  on('env.get', () => ({ value: '/home/me' }))
  on('clock.every', () => new Promise<never>(() => undefined))
  on('fs.exists', (_, e) => ({
    value: [...files.keys()].some(k => e.path === k || e.path.endsWith(`/${k}`) || k.startsWith(`${e.path}/`)),
  }))
  on('fs.read', (_, e) => ({ value: files.get(key(e.path) ?? e.path) ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', (_, e) => ({
    value: [...files.keys()]
      .filter(k => k.startsWith(`${e.path}/`))
      .map(k => ({ name: k.slice(e.path!.length + 1), kind: 'file' as const, size: 1, mtimeMs: 1 })) as never,
  }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'board', args: '' } as never)

  const entry = JSON.parse(files.get('/home/me/.claude/dev-team/board/spec-app__SPEC-1.json') ?? '{}')
  expect({ done: entry.planDone, total: entry.planTotal }).toEqual({ done: 2, total: 3 })
})
