import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const BAND = {
  plugin: 'teardown-ledger',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

const PANE = {
  plugin: 'teardown-ledger',
  component: 'Pane',
  requestId: 'teardown',
  props: {
    title: 'Teardown ledger',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const DAY = 86_400_000

type Ran = { out?: string; err?: string; fail?: string; deny?: string; task?: string }
type Bash = { tool: 'Bash'; command: string; run_in_background?: boolean; agentId?: string }

// `$.tool.call` is typed over every MCP tool connected where the mod last loaded; after a desktop session that is too deep for tsc.
const call = ($: { tool: { call: unknown } }, input: Bash) => ($.tool.call as (input: Bash) => Promise<unknown>)(input)

type Disk = { entries?: unknown; isFull?: boolean }

const engine = (on: On, entries: readonly object[] = [], now = 0, hasBeneath = true, disk?: Disk) => {
  const runs = new Map<string, Ran>()
  if (disk === undefined) mock.store(on, { entries })
  else {
    on('store.get', () => ({ value: disk.entries as never }))
    on('store.set', (_, e) => {
      if (disk.isFull) throw new Error('disk full')
      disk.entries = e.value
      return { value: undefined }
    })
  }
  mock.clock(on, { now })
  on('session.cwd', () => ({ value: '/repo' }))
  const seen = { ran: [] as string[], commands: [] as string[], starts: 0 }
  on('session.start', (_, e) => {
    seen.starts += 1
    return { cwd: e.cwd }
  })
  const gone = new Set<string>()
  on('fs.exists', (_, e) => ({ value: !gone.has(e.path) }))
  on('command.register', (_, e) => {
    seen.commands.push(e.name)
    return { value: { command: 'teardown' } }
  })
  const ui = { calls: [] as string[], titles: [] as unknown[], copies: [] as object[], isShown: undefined as boolean | undefined }
  on('ui.open', (_, e) => {
    ui.calls.push(`open ${e.id}`)
    ui.titles.push(e.title)
    return { value: { isPlaced: true } }
  })
  on('ui.copy', (_, e) => {
    ui.copies.push({ text: e.text, surface: e.surface })
    return { value: { isCopied: true as const } }
  })
  on('ui.close', (_, e) => {
    ui.calls.push(`close ${e.id}`)
    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: ui.isShown === undefined ? [] : [{ id: 'teardown', title: 'Teardown ledger', isShown: ui.isShown, isFocused: false, isPlaced: true }],
  }))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    seen.ran.push(command)
    const ran = runs.get(command) ?? {}
    if (ran.deny !== undefined) return { deny: ran.deny }
    if (ran.fail !== undefined) return { result: ran.fail, text: ran.fail, isError: true as const }
    return { result: { stdout: ran.out ?? '', stderr: ran.err ?? '', interrupted: false, ...(ran.task !== undefined && { backgroundTaskId: ran.task }) } }
  })
  if (hasBeneath)
    on('ui.render', ($, e) => {
      const { Box, Text } = $.ui.resolve(e)
      return Box({ children: Text({ children: 'beneath' }) })
    })
  const sh = (command: string, ran: Ran = {}) => {
    runs.set(command, ran)
    return { tool: 'Bash', command } as const
  }
  return Object.assign(sh, { ui, gone, seen })
}

const shown = async (pane: { findAll: (query: object) => Promise<readonly { type: string; text: string }[]> }) =>
  (await pane.findAll({ type: 'Text' })).map(e => e.text)

const ROWS = ['handle', 'about', 'check'] as const

const listed = async ($: Engine, row: (typeof ROWS)[number] = 'handle') => {
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = await shown(pane)
  await pane.unmount()
  return texts.filter((_, i) => i % 3 === ROWS.indexOf(row))
}

const PS = '  PID TTY           TIME CMD'
const SILENT = { fail: 'Exit code 1' }

const SEEDED = [
  { id: 'a', at: 0, cwd: '/repo', kind: 'process', handle: 'node server.js', pid: '4242' },
  { id: 'b', at: 0, cwd: '/repo', kind: 'process', handle: 'npm run dev', port: '5173' },
  { id: 'c', at: 0, cwd: '/repo', kind: 'process', handle: 'npm run watch' },
  { id: 'd', at: 0, cwd: '/repo', kind: 'tmux', handle: 'probe' },
  { id: 'e', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa-run' },
] as const

test('with nothing unsettled the band is only what is beneath', async ($, on) => {
  engine(on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['beneath'])
    await band.unmount()
  }
})

test('what a command leaves running or lying around lands in the band count and the pane, with the check that settles it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('npm run dev -- --port 5173 > /tmp/dev.log 2>&1 &'))
  await call($, sh('tmux new-session -d -s probe "claude"'))
  await call($, sh('mkdir -p /tmp/qa-run/out'))
  await call($, sh('d=$(mktemp -d /tmp/probe.XXXXXX); echo "$d"', { out: '/tmp/probe.a1B2c3' }))
  await call($, sh('node server.js & echo $!', { out: '4242' }))
  await call($, { ...sh('cd web && npm run watch'), run_in_background: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.find({ key: 'teardown' }))?.props.label).toBe('🧹 Teardown 6')
    expect(await band.find({ type: 'Text', text: /^beneath$/ })).toBeDefined()
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await shown(pane)).toEqual([
      'npm run dev -- --port 5173',
      'process · /repo',
      'lsof -i :5173',
      'probe',
      'tmux session · /repo',
      "tmux has-session -t 'probe'",
      '/tmp/qa-run/out',
      'temp folder · /repo',
      "ls -d '/tmp/qa-run/out'",
      '/tmp/probe.a1B2c3',
      'temp folder · /repo',
      "ls -d '/tmp/probe.a1B2c3'",
      'node server.js',
      'process · /repo',
      'ps -p 4242',
      'npm run watch',
      'process · /repo',
      "pgrep -f 'npm run watch'",
    ])
    await pane.unmount()
  }
})

test('killing or removing settles nothing, nor does a check that still finds it; the absence check’s own output does', async ($, on) => {
  const sh = engine(on, SEEDED)
  const count = async () => {
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const label = (await band.find({ key: 'teardown' }))?.props.label
    await band.unmount()
    return label
  }

  await call($, sh('kill 4242'))
  await call($, sh('pkill -f "npm run"'))
  await call($, sh('tmux kill-session -t probe'))
  await call($, sh('rm -r /tmp/qa-run'))
  expect(await count()).toBe('🧹 Teardown 5')

  await call($, sh('ps -p 4242', { out: '  PID TTY           TIME CMD\n 4242 ttys001    0:00.10 node server.js' }))
  await call($, sh('lsof -i :5173', { out: 'COMMAND  PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\nnode    4242 kevin  21u  IPv6    0x1      0t0  TCP *:5173 (LISTEN)' }))
  await call($, sh("pgrep -f 'npm run watch'", { out: '4301' }))
  await call($, sh('tmux has-session -t probe'))
  await call($, sh('tmux ls', { out: 'probe: 1 windows (created Mon Nov 16 15:00:00 2026)' }))
  await call($, sh('ls -d /tmp/qa-run', { out: '/tmp/qa-run' }))
  expect(await count()).toBe('🧹 Teardown 5')

  await call($, sh('ps -p 4242', { fail: 'Exit code 1\n  PID TTY           TIME CMD' }))
  expect(await count()).toBe('🧹 Teardown 4')
  await call($, sh('lsof -i :5173', { fail: 'Exit code 1' }))
  expect(await count()).toBe('🧹 Teardown 3')
  await call($, sh("pgrep -fl 'npm run watch'", { fail: 'Exit code 1' }))
  expect(await count()).toBe('🧹 Teardown 2')
  await call($, sh('tmux has-session -t probe', { fail: "Exit code 1\ncan't find session: probe" }))
  expect(await count()).toBe('🧹 Teardown 1')
  await call($, sh('ls -d /private/tmp/qa-run', { fail: 'Exit code 1\nls: /private/tmp/qa-run: No such file or directory' }))
  expect(await count()).toBeUndefined()
})

test('a silent check that could have been skipped, piped away, redirected or never run is no receipt', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await call($, sh("cd /nowhere && pgrep -f 'npm run watch'", { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }))
  await call($, sh("pgrep -f 'npm run watch' | wc -l", { out: '0' }))
  await call($, sh("pgrep -f 'npm run watch' > /dev/null", { fail: 'Exit code 1' }))
  await call($, sh("pgrep 'npm run watch'", { fail: 'Exit code 1' }))
  await call($, sh("pgrep -f 'npm run watch'", { fail: 'The user doesn’t want to proceed with this tool use.' }))
  await call($, sh("pgrep -f 'npm run watch'", { deny: 'blocked by a guard' }))
  expect((await shown(pane))[0]).toBe('npm run watch')

  await call($, sh("pkill -f 'npm run watch'; sleep 1; pgrep -f 'npm run watch' || echo gone", { out: 'gone' }))
  expect(await shown(pane)).toEqual(['Nothing unsettled.'])
  await pane.unmount()
})

test('a command that mentions a temp path, quotes an ampersand, waits for its jobs or never ran records nothing', async ($, on) => {
  const sh = engine(on)
  await call($, sh('ls /tmp'))
  await call($, sh('cat /tmp/dev.log'))
  await call($, sh('echo "a & b"'))
  await call($, sh('curl -s "http://localhost:3000/a?x=1&y=2"'))
  await call($, sh('npm test && echo ok'))
  await call($, sh('npm test > /tmp/out.log 2>&1'))
  await call($, sh('npm test &> /tmp/out.log'))
  await call($, sh('npm run lint & npm run types & wait'))
  await call($, sh('mkdir -p build/tmp "$d/sub"'))
  await call($, sh('tmux new-session -d'))
  await call($, sh('d=$(mktemp -d)'))
  await call($, sh('sleep 600 &', { fail: 'The user doesn’t want to proceed with this tool use.' }))
  await call($, sh('sleep 601 &', { deny: 'blocked by a guard' }))

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await band.find({ key: 'teardown' })).toBeUndefined()
  await band.unmount()
})

test('an ampersand in a heredoc’s body starts no job; one after the heredoc does', async ($, on) => {
  const sh = engine(on)
  await call($, sh("python3 - <<'EOF'\ncommon = set(a) & set(b)\nprint(len(common))\nEOF"))
  await call($, sh('cd /repo && python3 -I - "$T/x" <<EOF\n    hit=sorted(seen & wip)\nEOF'))

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await band.find({ key: 'teardown' })).toBeUndefined()
  await band.unmount()

  await call($, sh("cat > notes.txt <<-'END'\n\ta & b\n\tEND\nnode server.js &"))
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shown(pane)).toEqual(['node server.js', 'process · /repo', "pgrep -f 'node server\\.js'"])
  await pane.unmount()
})

test('a background command is named by its first part that runs something, not by a variable it sets', async ($, on) => {
  const sh = engine(on)
  await call($, { ...sh('T=/tmp/work; cd $T && python3 runner.py last'), run_in_background: true })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shown(pane)).toEqual(['python3 runner.py last', 'process · /repo', "pgrep -f 'python3 runner\\.py last'"])
  await pane.unmount()
})

test('a temp folder that is no longer there settles itself, at the next Bash call or session start; one still there and a process stay', async ($, on) => {
  const sh = engine(on, [
    { id: 'a', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa-run' },
    { id: 'b', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa-keep' },
    { id: 'c', at: 0, cwd: '/repo', kind: 'process', handle: 'npm run watch' },
  ])
  const handles = async () => {
    const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const texts = (await shown(pane)).filter((_, i) => i % 3 === 0)
    await pane.unmount()
    return texts
  }

  sh.gone.add('/tmp/qa-run')
  await call($, sh('echo hi', { out: 'hi' }))
  expect(await handles()).toEqual(['/tmp/qa-keep', 'npm run watch'])

  sh.gone.add('/tmp/probe.a1B2c3')
  await call($, sh('d=$(mktemp -d /tmp/probe.XXXXXX); echo "$d"; rm -r "$d"', { out: '/tmp/probe.a1B2c3' }))
  expect(await handles()).toEqual(['/tmp/qa-keep', 'npm run watch'])

  sh.gone.add('/tmp/qa-keep')
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  expect(await handles()).toEqual(['npm run watch'])
})

test('a spawn is kept when a later part of its command failed, once however often it is seen, and marked when a subagent made it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('npm run dev & sleep 2; curl -sf localhost:5173', { fail: 'Exit code 7' }))
  await call($, sh('npm run dev &'))
  await call($, { ...sh('sleep 600 &'), agentId: 'agent-1' })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shown(pane)).toEqual([
    'npm run dev',
    'process · /repo',
    "pgrep -f 'npm run dev'",
    'sleep 600',
    'process · /repo · subagent',
    "pgrep -f 'sleep 600'",
  ])
  await pane.unmount()
})

test('a check settles what its own command made only when it comes after it', async ($, on) => {
  const sh = engine(on)
  await call($,
    sh('mkdir /tmp/qa-x && npm test; rm -r /tmp/qa-x; ls -d /tmp/qa-x', {
      fail: 'Exit code 1\nls: /tmp/qa-x: No such file or directory',
    }),
  )
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shown(pane)).toEqual(['Nothing unsettled.'])

  await call($, sh("pgrep -f 'sleep 600'; sleep 600 &", { fail: 'Exit code 1' }))
  expect((await shown(pane))[0]).toBe('sleep 600')
  await pane.unmount()
})

test('a folder shown gone takes what was made under it; a tmux listing without the session settles it', async ($, on) => {
  const sh = engine(on, [
    { id: 'a', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa-run/out' },
    { id: 'b', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa-runner' },
    { id: 'c', at: 0, cwd: '/repo', kind: 'tmux', handle: 'probe' },
    { id: 'd', at: 0, cwd: '/repo', kind: 'tmux', handle: 'keep' },
  ])
  await call($, sh('ls /tmp/qa-run', { fail: 'Exit code 1\nls: /tmp/qa-run: No such file or directory' }))
  await call($, sh('tmux ls', { out: 'keep: 1 windows (created Mon Nov 16 15:00:00 2026)' }))

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await shown(pane)).filter((_, i) => i % 3 === 0)).toEqual(['/tmp/qa-runner', 'keep'])
  await pane.unmount()
})

test('the ledger is the machine’s: another folder’s entry shows with where and how long ago, and Dismiss removes it for good', async ($, on) => {
  engine(
    on,
    [
      { id: 'a', at: 0, cwd: '/elsewhere', kind: 'process', handle: 'npm run dev', port: '5173' },
      { id: 'b', at: 3 * DAY, cwd: '/repo', kind: 'tmux', handle: 'probe' },
    ],
    3 * DAY + 1000,
  )

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shown(pane)).toEqual([
    'npm run dev',
    'process · /elsewhere · 3d ago',
    'lsof -i :5173',
    'probe',
    'tmux session · /repo',
    "tmux has-session -t 'probe'",
  ])
  await pane.press({ key: 'dismiss-a' })
  expect((await shown(pane))[0]).toBe('probe')
  await pane.unmount()

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await band.find({ key: 'teardown' }))?.props.label).toBe('🧹 Teardown 1')
  await band.unmount()
})

test('with only core’s own drawing beneath, the count gets a Box of its own under it and nothing is laid in a row', async ($, on) => {
  engine(on, [SEEDED[3]], 0, false)

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.findAll({})).map(e => `${e.type} ${e.props.flexDirection ?? ''}`)).toEqual(['Box column', 'engine ', 'Box ', 'Button '])
    await band.unmount()
  }
})

// The harness's own hooks draw as a mod named `test`, whose row is the `beneath` Box.
test('the row option puts the count on the named mod’s row, beside what is there, and draws no row of its own', { options: { row: 'test' } }, async ($, on) => {
  engine(on, [SEEDED[3]])

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.findAll({})).map(e => `${e.type} ${e.text}`)).toEqual([
      'Box beneath🧹 Teardown 1',
      'Box beneath',
      'Text beneath',
      'Button 🧹 Teardown 1',
    ])
    await band.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'dismiss-d' })
  await pane.unmount()

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await band.find({ key: 'teardown' })).toBeUndefined()
  expect((await band.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['beneath'])
  await band.unmount()
})

test('the count brings its pane forward: one open behind another tab is closed and opened again, any other is only opened', async ($, on) => {
  const { ui } = engine(on, [SEEDED[3]])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })

  await band.press({ key: 'teardown' })
  expect(ui.calls).toEqual(['open teardown'])

  ui.isShown = true
  await band.press({ key: 'teardown' })
  expect(ui.calls).toEqual(['open teardown', 'open teardown'])

  ui.isShown = false
  await band.press({ key: 'teardown' })
  expect(ui.calls).toEqual(['open teardown', 'open teardown', 'close teardown', 'open teardown'])
  await band.unmount()
})

test('Dismiss all asks once, Keep backs out, and the second press empties the ledger', async ($, on) => {
  engine(on, SEEDED.slice(0, 2))

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ key: 'clear' }))?.props.label).toBe('Dismiss all')
  expect(await pane.find({ key: 'keep' })).toBeUndefined()

  await pane.press({ key: 'clear' })
  expect((await pane.find({ key: 'clear' }))?.props.label).toBe('Dismiss all 2?')

  await pane.press({ key: 'keep' })
  expect((await pane.find({ key: 'clear' }))?.props.label).toBe('Dismiss all')

  await pane.press({ key: 'clear' })
  await pane.press({ key: 'dismiss-a' })
  expect((await pane.find({ key: 'clear' }))?.props.label).toBe('Dismiss all')
  expect((await shown(pane))[0]).toBe('npm run dev')

  await pane.press({ key: 'clear' })
  await pane.press({ key: 'clear' })
  expect(await shown(pane)).toEqual(['Nothing unsettled.'])
  expect(await pane.find({ key: 'clear' })).toBeUndefined()
  await pane.unmount()
})

test('a port is read from each way a command names one, and from nothing that only looks like it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('vite --port 5173 &'))
  await call($, sh('vite preview --port=5174 &'))
  await call($, sh('PORT=3000 node a.js &'))
  await call($, sh('node b.js http://localhost:8081 &'))
  await call($, sh('node c.js 127.0.0.1:8082 &'))
  await call($, sh('node d.js 0.0.0.0:8083 &'))
  await call($, sh('sudo python3 -m http.server 80 &'))
  await call($, sh('REPORT=2024 node e.js &'))
  await call($, sh('node f.js --port 123456 &'))

  expect(await listed($, 'check')).toEqual([
    'lsof -i :5173',
    'lsof -i :5174',
    'lsof -i :3000',
    'lsof -i :8081',
    'lsof -i :8082',
    'lsof -i :8083',
    'lsof -i :80',
    "pgrep -f 'node e\\.js'",
    "pgrep -f 'node f\\.js --port 123456'",
  ])
})

test('mkdir records every literal folder it names under /tmp or /private/tmp, and no other path', async ($, on) => {
  const sh = engine(on)
  await call($, sh('mkdir -p /tmp/qa-$USER'))
  await call($, sh('mkdir /tmp/qa-*'))
  await call($, sh('mkdir -p /tmp/'))
  await call($, sh('mkdir -p build/tmp/x'))
  await call($, sh('echo mkdir /tmp/x'))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh('mkdir -p /tmp/a/ "/tmp/b c" /private/tmp/d'))
  expect(await listed($)).toEqual(['/tmp/a', '/tmp/b c', '/private/tmp/d'])
})

test('mktemp -d records the folder it printed, by its template or the default name, and nothing else that was printed', async ($, on) => {
  const sh = engine(on)
  await call($, sh('mktemp /tmp/file.XXXXXX', { out: '/tmp/file.a1B2c3' }))
  await call($, sh('d=$(mktemp -d /tmp/r.XXXXXX); echo "$d is ready"', { out: '/tmp/r.m4N5o6 is ready' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh('d=$(mktemp -d); echo "$d"; pwd', { out: '/var/folders/zz/T/tmp.a1B2c3\n/repo' }))
  await call($, sh('d=$(mktemp -qd /tmp/q.XXX); echo "$d"; pwd', { out: '/tmp/q.g7H\n/repo' }))
  await call($, sh('cd "$(mktemp -d /tmp/p.XXXXXX)" && pwd -P', { out: '/private/tmp/p.d4E5f6' }))
  expect(await listed($)).toEqual(['/var/folders/zz/T/tmp.a1B2c3', '/tmp/q.g7H', '/private/tmp/p.d4E5f6'])
})

test('a tmux session is recorded by its literal name, and only when tmux itself makes it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('tmux new-session -d -s "$S"'))
  await call($, sh('echo tmux new-session -s probe'))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh('tmux new -d -s probe'))
  expect(await listed($, 'check')).toEqual(["tmux has-session -t 'probe'"])
})

test('a job is named by its command alone, without brackets, redirections, launchers or the variables set for it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('(node a.js >> /tmp/a.log 2>&1 &)'))
  await call($, sh('{ node b.js &> /tmp/b.log & }'))
  await call($, sh('(cd web; node c.js) &'))
  await call($, sh('API_KEY=s3cret NODE_ENV=test nohup node d.js &'))
  await call($, sh('exec node e.js &'))
  await call($, sh('setsid node f.js &'))
  expect(await listed($)).toEqual(['node a.js', 'node b.js', 'node c.js', 'node d.js', 'node e.js', 'node f.js'])
})

test('an ampersand in single quotes, past an escaped quote or in a heredoc line that starts like its last starts no job', async ($, on) => {
  const sh = engine(on)
  await call($, sh("awk '$1 & 1' numbers.txt"))
  await call($, sh('echo "5\\" & 6\\""'))
  await call($, sh("python3 - <<'EOF'\nEOF_SET = a & b\nEOF"))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a job on a heredoc’s first line or after a here-string is recorded', async ($, on) => {
  const sh = engine(on)
  await call($, sh('cat > app.conf <<EOF && node server.js &\nport 1\nEOF'))
  await call($, sh('read -r x <<<go\nnode watch.js &\ngo'))
  expect(await listed($)).toEqual(['node server.js', 'node watch.js'])
})

test('a background command is named past every part that only sets up its shell, whoever put it in the background', async ($, on) => {
  const sh = engine(on)
  await call($, { ...sh('export A=1; node a.js'), run_in_background: true })
  await call($, { ...sh('source ./env; node b.js'), run_in_background: true })
  await call($, { ...sh('set -a; node c.js'), run_in_background: true })
  await call($, { ...sh('. ./env; node d.js'), run_in_background: true })
  await call($, { ...sh('\nnode e.js'), run_in_background: true })
  await call($, { ...sh('PORT=3000 node f.js; node after.js'), run_in_background: true })
  await call($, sh('node g.js', { task: 'b1' }))
  expect(await listed($)).toEqual(['node a.js', 'node b.js', 'node c.js', 'node d.js', 'node e.js', 'node f.js', 'node g.js'])
})

test('a printed number is a pid only when the command echoes $! and has one job; a pid is checked before a port', async ($, on) => {
  const sh = engine(on)
  await call($, sh('node a.js & sleep 1; curl -s -w "%{http_code}" example.test', { out: '200' }))
  await call($, sh('node b.js & node c.js & echo $!', { out: '4243' }))
  await call($, sh('vite --port 5173 & echo $!', { out: '4244' }))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'node a\\.js'", "pgrep -f 'node b\\.js'", "pgrep -f 'node c\\.js'", 'ps -p 4244'])
})

test('one command’s twin jobs are one entry; a process and a tmux session of one name are two', async ($, on) => {
  const sh = engine(on)
  await call($, sh('node a.js & node a.js &'))
  expect(await listed($)).toEqual(['node a.js'])
  await call($, sh('probe & tmux new-session -d -s probe'))
  expect(await listed($, 'about')).toEqual(['process · /repo', 'process · /repo', 'tmux session · /repo'])
})

test('two things one command made are dismissed one at a time', async ($, on) => {
  const sh = engine(on)
  await call($, sh('mkdir /tmp/a /tmp/b'))
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const [first] = await pane.findAll({ type: 'Button', text: /^Dismiss$/ })
  await pane.press({ key: first?.key ?? '' })
  await pane.unmount()
  expect(await listed($)).toEqual(['/tmp/b'])
})

test('an entry’s age counts the whole days since it was made', async ($, on) => {
  const sh = engine(
    on,
    [
      { id: 'a', at: 8 * DAY, cwd: '/repo', kind: 'process', handle: 'node a.js' },
      { id: 'b', at: 8 * DAY + 1, cwd: '/repo', kind: 'process', handle: 'node b.js' },
      { id: 'c', at: 7 * DAY + 1, cwd: '/repo', kind: 'process', handle: 'node c.js' },
    ],
    9 * DAY,
  )
  await call($, sh('node d.js &'))
  expect(await listed($, 'about')).toEqual(['process · /repo · 1d ago', 'process · /repo', 'process · /repo · 1d ago', 'process · /repo'])
})

test('the check shown for a command with quotes is one the shell reads back as that command', async ($, on) => {
  const sh = engine(on)
  await call($, sh("node -e 'serve()' &"))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'node -e '\\''serve\\(\\)'\\'''"])
})

test('a check that has not shown this very thing gone settles nothing', async ($, on) => {
  const sh = engine(on, [...SEEDED, { id: 'f', at: 0, cwd: '/repo', kind: 'process', handle: '/tmp/qa-bin' }])
  const checks: [string, Ran][] = [
    ["pgrep -f 'npm run watch' | grep -v grep", SILENT],
    ["pgrep -f 'npm run watch' |& grep -v grep", SILENT],
    ["true || pgrep -f 'npm run watch'", {}],
    ["cd /nowhere && echo x | pgrep -f 'npm run watch'", { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }],
    ["cd /nowhere && echo x |& pgrep -f 'npm run watch'", { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }],
    ['pgrep -f npm run watch', SILENT],
    ["pgrep -fx 'npm run'", SILENT],
    ["pgrep -fl 'npm run watch'", { out: '4301 npm run watch' }],
    ["pgrep -f 'npm run watch'", { fail: 'Exit code 3\npgrep: Cannot get process list' }],
    ["pgrep -f 'NPM RUN WATCH'", SILENT],
    ['pgrep -f probe', SILENT],
    ['pgrep -f another-server', SILENT],
    ['ps -p 4242 | head -1', { out: PS }],
    ['ps -p 4242 > /tmp/ps.txt; ps -p 1', { out: `${PS}\n    1 ??         1:02.03 /sbin/launchd` }],
    ['cd /nowhere && ps -p 4242', { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }],
    ['ps -p 9999', { fail: `Exit code 1\n${PS}` }],
    ['lsof -i :5173 -a -u nobody', SILENT],
    ['lsof -t :5173 2>/dev/null', SILENT],
    ['cd /nowhere && lsof -i :5173', { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }],
    ['lsof -ti :5173', { out: '4242' }],
    ['lsof -nP -i :5173', { fail: 'Exit code 1\nlsof: WARNING: can’t stat() a file system' }],
    ['lsof -i :9999', SILENT],
    ['tmux has-session -t other', { fail: "Exit code 1\ncan't find session: other" }],
    ["tmux has-session -t 'npm run watch'", { fail: "Exit code 1\ncan't find session: npm run watch" }],
    ["tmux ls -f '#{m:k*,#{session_name}}'", { out: 'keep: 1 windows (created Mon Nov 16 15:00:00 2026)' }],
    ['cd /nowhere && tmux ls', { fail: 'Exit code 1\ncd: no such file or directory: /nowhere' }],
    ['cat /tmp/qa-run/log; ls /tmp/qa-run', { err: 'cat: /tmp/qa-run/log: No such file or directory' }],
    ['ls /tmp/qa-run', { fail: 'Exit code 1\nls: /tmp/qa-run: Permission denied' }],
    ['ls /tmp/qa-run/out', { fail: 'Exit code 1\nls: /tmp/qa-run/out: No such file or directory' }],
    ['ls /tmp/qa-bin', { fail: 'Exit code 1\nls: /tmp/qa-bin: No such file or directory' }],
  ]
  for (const [command, ran] of checks) {
    await call($, sh(command, ran))
    expect([command, ...(await listed($))]).toEqual([command, 'node server.js', 'npm run dev', 'npm run watch', 'probe', '/tmp/qa-run', '/tmp/qa-bin'])
  }
})

test('each way of asking that did show absence settles its own entry and no other', async ($, on) => {
  const made = (kind: string, handle: string, more: object = {}) => ({ id: handle, at: 0, cwd: '/repo', kind, handle, ...more })
  const sh = engine(on, [
    made('process', 'node a.js'),
    made('process', 'node b.js'),
    made('process', 'node c.js'),
    made('process', 'node d.js'),
    made('process', 'node e.js'),
    made('process', "awk '$1 > 5'"),
    made('process', 'node f.js', { pid: '99' }),
    made('process', 'node g.js', { port: '5174' }),
    made('dir', '/tmp/qa-stat'),
    made('dir', '/tmp/qa-slash'),
    made('dir', '/tmp/qa+1'),
    made('dir', '/tmp/qa-err'),
    made('dir', '/tmp/qa-late'),
    made('dir', '/var/folders/zz/T/tmp.a1B2c3'),
    made('process', 'node keep.js'),
  ])
  const checks: [string, Ran, string][] = [
    ["pgrep -f 'node a' 2>/dev/null", SILENT, 'node a.js'],
    ["pgrep -f 'node b' 2>&1", SILENT, 'node b.js'],
    ['pgrep -f "node c"', SILENT, 'node c.js'],
    ["pkill -f 'node d'\npgrep -f 'node d'", SILENT, 'node d.js'],
    ["pgrep -fi 'NODE E'", SILENT, 'node e.js'],
    ["pgrep -f '1 > 5'", SILENT, "awk '$1 > 5'"],
    ['ps -p 99; ps -p 991', { out: `${PS}\n${PS}\n  991 ttys001    0:00.10 node` }, 'node f.js'],
    ['lsof -nP -iTCP:5174 -sTCP:LISTEN', SILENT, 'node g.js'],
    ['stat /tmp/qa-stat', { fail: 'Exit code 1\nstat: /tmp/qa-stat: stat: No such file or directory' }, '/tmp/qa-stat'],
    ['ls -d /tmp/qa-slash/', { fail: 'Exit code 1\nls: /tmp/qa-slash/: No such file or directory' }, '/tmp/qa-slash'],
    ['ls -d /tmp/qa+1', { fail: 'Exit code 1\nls: /tmp/qa+1: No such file or directory' }, '/tmp/qa+1'],
    ['ls -d /tmp/qa-err; true', { err: 'ls: /tmp/qa-err: No such file or directory' }, '/tmp/qa-err'],
    ['ls -d /tmp/qa-late', { fail: 'ls: /tmp/qa-late: No such file or directory\nExit code 1' }, '/tmp/qa-late'],
    [
      'ls -d /private/var/folders/zz/T/tmp.a1B2c3',
      { fail: 'Exit code 1\nls: /private/var/folders/zz/T/tmp.a1B2c3: No such file or directory' },
      '/var/folders/zz/T/tmp.a1B2c3',
    ],
  ]
  let left = await listed($)
  for (const [command, ran, handle] of checks) {
    await call($, sh(command, ran))
    const now = await listed($)
    expect([command, ...left.filter(h => !now.includes(h))]).toEqual([command, handle])
    left = now
  }
  expect(left).toEqual(['node keep.js'])

  await call($, sh("sleep 1 & pgrep -f 'node keep'", SILENT))
  expect(await listed($)).toEqual(['sleep 1'])
})

test('tmux settles a session by any spelling of the check, and every session when no server runs', async ($, on) => {
  const sh = engine(
    on,
    ['a', 'b', 'c', 'd', 'e', 'f', 'keep', 'last'].map(handle => ({ id: handle, at: 0, cwd: '/repo', kind: 'tmux', handle })),
  )
  await call($, sh('tmux has -t a', { fail: "Exit code 1\ncan't find session: a" }))
  expect(await listed($)).toEqual(['b', 'c', 'd', 'e', 'f', 'keep', 'last'])
  await call($, sh('tmux has-session -t =b', { fail: "Exit code 1\ncan't find session: b" }))
  expect(await listed($)).toEqual(['c', 'd', 'e', 'f', 'keep', 'last'])
  await call($, sh('tmux has-session -t c:', { fail: "Exit code 1\ncan't find session: c" }))
  expect(await listed($)).toEqual(['d', 'e', 'f', 'keep', 'last'])
  await call($, sh('tmux has-session -t d', { fail: 'Exit code 1\nno server running on /private/tmp/tmux-501/default' }))
  expect(await listed($)).toEqual(['e', 'f', 'keep', 'last'])
  await call($, sh('tmux has-session -t e', { fail: 'Exit code 1\nerror connecting to /private/tmp/tmux-501/default (No such file or directory)' }))
  expect(await listed($)).toEqual(['f', 'keep', 'last'])
  await call($, sh('tmux list-sessions', { out: 'f2: 1 windows (created Mon Nov 16 15:00:00 2026)\nkeep: 2 windows (created Mon Nov 16 15:00:00 2026)\nlast: 1 windows (created Mon Nov 16 15:00:00 2026)' }))
  expect(await listed($)).toEqual(['keep', 'last'])
  await call($, sh('tmux ls', { fail: 'Exit code 1\nno server running on /private/tmp/tmux-501/default' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a check the mod cannot read does not lose what its command left behind', async ($, on) => {
  const sh = engine(on)
  await call($, sh("sleep 600 & pgrep -f '*.js'", SILENT))
  await call($, sh('sleep 601 & ps -p $(pgrep node)', { out: `${PS}\n 4242 ttys001    0:00.10 node` }))
  expect(await listed($)).toEqual(['sleep 600', 'sleep 601'])
})

test('the first command on a machine with no ledger yet is recorded, and so is each of two run side by side', async ($, on) => {
  const sh = engine(on, [], 0, true, {})
  expect(await listed($)).toEqual(['Nothing unsettled.'])
  await call($, sh('node a.js &'))
  await Promise.all([call($, sh('node b.js &')), call($, sh('node c.js &'))])
  expect(await listed($)).toEqual(['node a.js', 'node b.js', 'node c.js'])
})

test('an entry another session wrote or settled is seen at the next draw', async ($, on) => {
  const disk: Disk = { entries: [SEEDED[3]] }
  engine(on, [], 0, true, disk)
  expect(await listed($)).toEqual(['probe'])
  disk.entries = [SEEDED[2], { ...SEEDED[4], cwd: '/elsewhere' }]
  expect(await listed($)).toEqual(['npm run watch', '/tmp/qa-run'])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await band.find({ key: 'teardown' }))?.props.label).toBe('🧹 Teardown 2')
  await band.unmount()
})

test('a write that failed does not stop the next one', async ($, on) => {
  const disk: Disk = { isFull: true }
  const sh = engine(on, [], 0, true, disk)
  await call($, sh('node a.js &'))
  disk.isFull = false
  await call($, sh('node b.js &'))
  expect(await listed($)).toContain('node b.js')
})

test('a process named by a path is not settled by that path being gone', async ($, on) => {
  const sh = engine(on, [{ id: 'a', at: 0, cwd: '/repo', kind: 'process', handle: '/tmp/qa-bin' }])
  sh.gone.add('/tmp/qa-bin')
  await call($, sh('echo hi', { out: 'hi' }))
  expect(await listed($)).toEqual(['/tmp/qa-bin'])
})

test('a Dismiss all waiting for its second press outlasts a command that changes nothing', async ($, on) => {
  const sh = engine(on, SEEDED)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'clear' })
  await call($, sh('echo hi', { out: 'hi' }))
  expect((await pane.find({ key: 'clear' }))?.props.label).toBe('Dismiss all 5?')
  await pane.unmount()
})

test('a command and its result pass through as they were', async ($, on) => {
  const sh = engine(on, SEEDED)
  const ran = await call($, sh('rm -r /tmp/qa-run; ls', { out: 'a.txt', err: 'rm: refused' }))
  expect(ran).toEqual({ result: { stdout: 'a.txt', stderr: 'rm: refused', interrupted: false } })
  expect(sh.seen.ran).toEqual(['rm -r /tmp/qa-run; ls'])
})

test('a session start registers /teardown, runs no command and goes on to the other mods; /teardown opens the pane', async ($, on) => {
  const { ui, seen } = engine(on, SEEDED)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  expect(seen).toEqual({ ran: [], commands: ['teardown'], starts: 1 })

  await $.command.run({ command: 'teardown', args: '', origin: { kind: 'human' }, presentation: { isFullscreen: false } } as never)
  expect(ui.calls).toEqual(['open teardown'])
  expect(ui.titles).toEqual(['Teardown ledger'])
})

test('a band already drawn follows the ledger, and shows no count during a survey', async ($, on) => {
  const sh = engine(on, [SEEDED[3]])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await call($, sh('node a.js &'))
  expect((await band.find({ key: 'teardown' }))?.props.label).toBe('🧹 Teardown 2')
  await band.unmount()

  const survey = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' })
  expect((await survey.findAll({})).map(e => `${e.type} ${e.text}`)).toEqual(['Box beneath', 'Text beneath'])
  await survey.unmount()
})

test('spaces around the row option’s name do not cost the count its row', { options: { row: ' test ' } }, async ($, on) => {
  engine(on, [SEEDED[3]])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await band.find({ key: 'teardown' }))?.props.label).toBe('🧹 Teardown 1')
  await band.unmount()
})

test('Copy check puts the entry’s check on the clipboard of the surface it was pressed on', async ($, on) => {
  const { ui } = engine(on, SEEDED)
  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    await pane.press({ key: 'copy-b' })
    await pane.unmount()
  }
  expect(ui.copies).toEqual([
    { text: 'lsof -i :5173', surface: 'terminal' },
    { text: 'lsof -i :5173', surface: 'desktop' },
  ])
})

const KEPT = [
  { id: 'a', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/keep' },
  { id: 'b', at: 0, cwd: '/repo', kind: 'dir', handle: '/tmp/qa' },
] as const

test('a path shown missing does not settle the other folders its parent holds', async ($, on) => {
  const sh = engine(on, KEPT)
  await call($, sh('ls /tmp /tmp/gone', { fail: 'Exit code 1\nls: /tmp/gone: No such file or directory\n/tmp:\nkeep\nqa' }))
  expect(await listed($)).toEqual(['/tmp/keep', '/tmp/qa'])
})

test('a path shown missing does not settle a folder whose name it starts with', async ($, on) => {
  const sh = engine(on, KEPT)
  await call($, sh('ls -d /tmp/qa /tmp/qa-run', { fail: 'Exit code 1\nls: /tmp/qa-run: No such file or directory\n/tmp/qa' }))
  expect(await listed($)).toEqual(['/tmp/keep', '/tmp/qa'])
})

test('a ps row that opens with another column still shows its pid alive', async ($, on) => {
  const sh = engine(on, [SEEDED[0]])
  const header = '  UID   PID  PPID   C STIME   TTY           TIME CMD'
  await call($, sh('ps -f -p 4242', { out: `${header}\n  501  4242     1   0  3:00PM ttys001    0:00.10 node server.js` }))
  expect(await listed($)).toEqual(['node server.js'])
  await call($, sh('ps -f -p 4242', { fail: `Exit code 1\n${header}` }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

const session = (handle: string) => ({ id: handle, at: 0, cwd: '/repo', kind: 'tmux', handle })

test('a session reported gone settles that session, not another the same command asked about', async ($, on) => {
  const sh = engine(on, [session('a'), session('b')])
  await call($, sh('tmux has-session -t a; tmux has-session -t b', { err: "can't find session: a" }))
  expect(await listed($)).toEqual(['b'])
})

test('a kill-session that failed and skipped the listing after it settles no session', async ($, on) => {
  const sh = engine(on, [session('keep')])
  await call($, sh('tmux kill-session -t a && tmux ls', { fail: "Exit code 1\ncan't find session: a" }))
  expect(await listed($)).toEqual(['keep'])
})

test('a UDP check does not settle a server listening on TCP', async ($, on) => {
  const sh = engine(on, [SEEDED[1]])
  await call($, sh('lsof -iUDP:5173', SILENT))
  await call($, sh('lsof -nP -iudp:5173', SILENT))
  expect(await listed($)).toEqual(['npm run dev'])
  await call($, sh('lsof -nP -iTCP:5173', SILENT))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a check the shell could not find settles nothing, in zsh’s wording as in bash’s', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("pgrep -f 'npm run watch'", { fail: 'Exit code 127\nzsh:1: command not found: pgrep' }))
  await call($, sh('lsof -i :5173', { fail: 'Exit code 127\n(eval):1: command not found: lsof' }))
  await call($, sh("pgrep -fl 'npm run watch'", { fail: 'Exit code 127\nbash: pgrep: command not found' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])
})

test('a check run as a background task has printed nothing yet, and settles nothing', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, { ...sh("pgrep -f 'npm run watch'", { task: 'b1' }), run_in_background: true })
  await call($, sh('lsof -i :5173', { task: 'b2' }))
  expect((await listed($)).filter(handle => handle.startsWith('npm'))).toEqual(['npm run dev', 'npm run watch'])
})

test('a silent check inside an if, a loop or a function body may never have run, and settles nothing', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh('if [ -n "$X" ]; then\n  pgrep -f \'npm run watch\'\nfi'))
  await call($, sh('while [ -f /tmp/go ]; do\n  lsof -i :5173\ndone'))
  await call($, sh("gone() {\n  pgrep -f 'npm run watch'\n}"))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])

  await call($, sh("pgrep -f 'npm run watch'", SILENT))
  expect(await listed($)).toEqual(['npm run dev'])
})

test('a check written into a heredoc’s body was not run, and settles nothing', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  await call($, sh("cat > check.sh <<'EOF'\npgrep -f 'npm run watch'\nEOF"))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('a tmux or mkdir line in a heredoc’s body makes no entry; the same line after the heredoc does', async ($, on) => {
  const sh = engine(on)
  await call($, sh("cat > up.sh <<'EOF'\ntmux new-session -d -s probe\nmkdir -p /tmp/qa-up\nEOF"))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh("cat > notes.txt <<'EOF'\nstart the probe\nEOF\ntmux new-session -d -s probe"))
  expect(await listed($)).toEqual(['probe'])
})

test('a job checked gone and started again by one command is listed again', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  await call($, sh("pkill -f 'npm run watch'; pgrep -f 'npm run watch'; npm run watch &"))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('a job started again under another pid, or with none shown, is its own entry: the old pid shown gone leaves it listed', async ($, on) => {
  const sh = engine(on, [SEEDED[0]])
  await call($, sh('node server.js & echo $!', { out: '5204' }))
  expect(await listed($, 'check')).toEqual(['ps -p 4242', 'ps -p 5204'])

  await call($, sh('ps -p 4242', { fail: `Exit code 1\n${PS}` }))
  expect(await listed($, 'check')).toEqual(['ps -p 5204'])

  await call($, sh('node server.js &'))
  await call($, sh('node server.js &'))
  expect(await listed($, 'check')).toEqual(['ps -p 5204', "pgrep -f 'node server\\.js'"])
})

test('with two bare numbers printed, neither is taken for the pid', async ($, on) => {
  const sh = engine(on)
  await call($, sh('wc -l < a.txt; npm run watch & echo $!', { out: '      12\n4242' }))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'npm run watch'"])
})

test('only the shell’s own wait, bare or with a job, means the jobs were waited for', async ($, on) => {
  const sh = engine(on)
  await call($, sh('npm test & wait $!'))
  await call($, sh('npm run lint &\nwait'))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh('npm run watch & wait-on http://localhost:3000'))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('a variable whose quoted value holds a space is left out of the job’s name whole', async ($, on) => {
  const sh = engine(on)
  await call($, sh('TOKEN="abc s3cret" npm run watch &'))
  await call($, sh("GREETING='hi there' NODE_ENV=test node a.js &"))
  expect(await listed($)).toEqual(['npm run watch', 'node a.js'])
})

test('a background command is named past a variable set to a quoted value with a space', async ($, on) => {
  const sh = engine(on)
  await call($, { ...sh('TOKEN="abc s3cret"; node b.js'), run_in_background: true })
  expect(await listed($)).toEqual(['node b.js'])
})

test('entries made by two commands in one millisecond are told apart: one is dismissed, or swept, without the other', async ($, on) => {
  const sh = engine(on)
  await Promise.all([call($, sh('mkdir /tmp/v-a')), call($, sh('mkdir /tmp/v-b'))])
  await Promise.all([call($, sh('node a.js &')), call($, sh('node b.js &'))])

  sh.gone.add('/tmp/v-a')
  await call($, sh('echo hi', { out: 'hi' }))
  expect(await listed($)).toEqual(['/tmp/v-b', 'node a.js', 'node b.js'])

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const dismiss = await pane.findAll({ type: 'Button', text: /^Dismiss$/ })
  await pane.press({ key: dismiss[1]?.key ?? '' })
  await pane.unmount()
  expect(await listed($)).toEqual(['/tmp/v-b', 'node b.js'])
})

test('mktemp -d -t records the folder made under the name it was given, and no other path that was printed', async ($, on) => {
  const sh = engine(on)
  await call($, sh('d=$(mktemp -d -t qa); echo "$d"; pwd', { out: '/var/folders/zz/T/qa.3fBPvQzfAe\n/repo/qatools' }))
  await call($, sh('d=$(mktemp -dt run); echo "$d"', { out: '/var/folders/zz/T/run.FSDFs9hEXf' }))
  await call($, sh('d=$(mktemp -d -t probe.XXXXXX); echo "$d"', { out: '/var/folders/zz/T/probe.XXXXXX.35MEOClkrt' }))
  await call($, sh('d=$(mktemp -d -t gnu.XXXXXX); echo "$d"', { out: '/tmp/gnu.a1B2c3' }))
  expect(await listed($)).toEqual([
    '/var/folders/zz/T/qa.3fBPvQzfAe',
    '/var/folders/zz/T/run.FSDFs9hEXf',
    '/var/folders/zz/T/probe.XXXXXX.35MEOClkrt',
    '/tmp/gnu.a1B2c3',
  ])
})

test('a heredoc opened with a double-quoted word has its body left unread too', async ($, on) => {
  const sh = engine(on)
  await call($, sh('python3 - <<"EOF"\nx = a & b\nEOF'))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('/teardown brings a pane open behind another tab forward', async ($, on) => {
  const { ui } = engine(on, SEEDED)
  ui.isShown = false
  await $.command.run({ command: 'teardown', args: '', origin: { kind: 'human' }, presentation: { isFullscreen: false } } as never)
  expect(ui.calls).toEqual(['close teardown', 'open teardown'])
})

const TWINS = [
  { id: 'p', at: 0, cwd: '/elsewhere', kind: 'process', handle: 'probe' },
  { id: 't', at: 0, cwd: '/repo', kind: 'tmux', handle: 'probe' },
] as const

test('Dismiss removes the entry pressed, not another of the same name', async ($, on) => {
  engine(on, TWINS)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'dismiss-t' })
  await pane.unmount()
  expect(await listed($, 'about')).toEqual(['process · /elsewhere'])
})

test('Dismiss all removes every entry, another folder’s too', async ($, on) => {
  engine(on, TWINS)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'clear' })
  await pane.press({ key: 'clear' })
  expect(await shown(pane)).toEqual(['Nothing unsettled.'])
  await pane.unmount()
})

test('a failed call comes back as it was', async ($, on) => {
  const sh = engine(on, SEEDED)
  expect(await call($, sh("pgrep -f 'npm run watch'", { fail: 'Exit code 1' }))).toEqual({ result: 'Exit code 1', text: 'Exit code 1', isError: true })
})

const job = (pid: string) => ({ id: pid, at: 0, cwd: '/repo', kind: 'process', handle: `node ${pid}.js`, pid })

test('ps -p looks for the pid under the PID column: a failed kill, an echo or another column naming it is no row', async ($, on) => {
  const sh = engine(on, ['4242', '4243', '4244', '4245', '4246'].map(job))
  await call($, sh('kill 4242; ps -p 4242', { fail: `Exit code 1\n(eval):kill:1: kill 4242 failed: no such process\n${PS}` }))
  await call($, sh('echo "killing 4243"; kill 4243; sleep 1; ps -p 4243', { fail: `Exit code 1\nkilling 4243\n${PS}` }))
  await call($, sh('ps -p 4244 || echo "process 4244 is gone"', { out: `${PS}\nprocess 4244 is gone` }))
  await call($, sh('kill 4245; ps -p 4245; ps -axo pid,ppid,command | grep vite', { out: `${PS}\n 5000  4245 node vite` }))
  expect(await listed($, 'check')).toEqual(['ps -p 4246'])

  await call($, sh('ps -o lstart,pid -p 4246', { out: 'STARTED                        PID\nWed Dec 23 11:58:32 2026      4246' }))
  expect(await listed($, 'check')).toEqual(['ps -p 4246'])
})

test('jobs waited for inside a subshell or a brace group are not listed', async ($, on) => {
  const sh = engine(on)
  await call($, sh('(npm test & npm run lint & wait)'))
  await call($, sh('(npm test & npm run lint & wait) && echo ok', { out: 'ok' }))
  await call($, sh('time (npm run a & npm run b & wait)'))
  await call($, sh('{ npm run a & npm run b & wait; }'))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('the pid is the number the command’s own echo of $! printed: a status code after it is not one, and $! sent elsewhere prints none', async ($, on) => {
  const sh = engine(on)
  await call($, sh("npm run dev & echo $!; sleep 2; curl -s -o /dev/null -w '%{http_code}' localhost:5173", { out: '5103\n200' }))
  await call($, sh('node a.js & echo $!; sleep 2; pgrep -f "node a.js"', { out: '5104\n5104' }))
  await call($, sh('node b.js & PID=$!; echo "$PID"; sleep 1; curl -s -o /dev/null -w "%{http_code}" example.test', { out: '5105\n200' }))
  await call($, sh("node c.js & echo $! > /tmp/p; sleep 2; curl -s -o /dev/null -w '%{http_code}' example.test", { out: '200' }))
  await call($, sh('node d.js & echo "pid $!"; sleep 2; curl -s -o /dev/null -w "%{http_code}" example.test', { out: 'pid 40064\n200' }))
  await call($, sh("node e.js & PID=$!; sleep 2; curl -s -o /dev/null -w '%{http_code}' example.test", { out: '200' }))
  expect(await listed($, 'check')).toEqual([
    'ps -p 5103',
    'ps -p 5104',
    'ps -p 5105',
    "pgrep -f 'node c\\.js'",
    "pgrep -f 'node d\\.js'",
    "pgrep -f 'node e\\.js'",
  ])
})

test('one ps settles every pid it was asked about and shows gone, and keeps the one it lists', async ($, on) => {
  const sh = engine(on, [job('4242'), job('4243')])
  for (const pid of ['5101', '5102', '5103']) await call($, sh('npm test > /tmp/t.log 2>&1 & echo $!', { out: pid }))
  await call($, sh('ps -p 5101,5102,5103', { out: `${PS}\n 5103 ttys001    0:00.10 npm test` }))
  expect(await listed($, 'check')).toEqual(['ps -p 4242', 'ps -p 4243', 'ps -p 5103'])

  await call($, sh('ps -p 4242 -p 4243 -p 5103', { fail: `Exit code 1\n${PS}` }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('another tool the shell could not find does not void a check that ran', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh('timeout 5 true; pgrep -f "npm run watch"', { fail: 'Exit code 1\n(eval):1: command not found: timeout' }))
  await call($, sh('timeout 5 true; lsof -i :5173', { fail: 'Exit code 1\n(eval):1: command not found: timeout' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a check with its errors hidden whose tool was not found gives no receipt', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("pgrep -f 'npm run watch' 2>/dev/null", { fail: 'Exit code 127' }))
  await call($, sh('lsof -i :5173 2>/dev/null', { fail: 'Exit code 127' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])
})

test('a silent check inside a one-line group or function, or a subshell after && or ||, may never have run', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  await call($, sh('[ -n "$X" ] && { echo checking; pgrep -f \'npm run watch\'; }', SILENT))
  await call($, sh("gone() { echo checking; pgrep -f 'npm run watch'; }"))
  await call($, sh("test -d dist || { npm run build; pgrep -f 'npm run watch'; }"))
  await call($, sh("[ -f /tmp/go ] && (\n  pgrep -f 'npm run watch'\n)", SILENT))
  await call($, sh("[ -f /tmp/go ] && (echo a; pgrep -f 'npm run watch'; echo b)", SILENT))
  expect(await listed($)).toEqual(['npm run watch'])

  await call($, sh("awk '{ print $1 }' pids.txt; xargs -I {} echo {} < pids.txt; (cd web && npm run stop); pgrep -f 'npm run watch'", SILENT))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a heredoc opened with a backslashed or hyphenated word has its body left unread too', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  await call($, sh("cat > c.sh <<\\EOF\npgrep -f 'npm run watch'\ntmux new-session -d -s probe\nEOF"))
  await call($, sh("cat > c.sh <<'END-SH'\npgrep -f 'npm run watch'\nnode x.js &\nEND-SH"))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('mktemp -d -t takes a quoted name, and only a path under a temp root', async ($, on) => {
  const sh = engine(on)
  await call($, sh('d=$(mktemp -d -t "tfqa"); echo "$d"', { out: '/var/folders/zz/T/tfqa.16umppXoXe' }))
  await call($, sh("d=$(mktemp -d -t 'trqa'); echo $d", { out: '/private/var/folders/zz/T/trqa.zerYJmHOvF' }))
  await call($, sh('d=$(mktemp -d -t app); cp x "$d"; ls /repo/app.json', { out: '/repo/app.json' }))
  expect(await listed($)).toEqual(['/var/folders/zz/T/tfqa.16umppXoXe', '/private/var/folders/zz/T/trqa.zerYJmHOvF'])
})

test('what one command starts, stops, checks gone and starts again stays listed once', async ($, on) => {
  const sh = engine(on)
  await call($, sh("npm run watch & sleep 1; pkill -f 'npm run watch'; pgrep -f 'npm run watch'; npm run watch &"))
  await call($, sh('mkdir /tmp/w; rm -r /tmp/w; ls -d /tmp/w; mkdir /tmp/w', { err: 'ls: /tmp/w: No such file or directory' }))
  expect(await listed($)).toEqual(['npm run watch', '/tmp/w'])
})

test('a check that hangs on && across a line break, follows an exit, or is a ps skipped beside one that ran, settles nothing', async ($, on) => {
  const sh = engine(on, [SEEDED[0], SEEDED[2]])
  await call($, sh("test -f /tmp/go && \\\n  pgrep -f 'npm run watch'", SILENT))
  await call($, sh("test -f /tmp/go &&\n  pgrep -f 'npm run watch'", SILENT))
  await call($, sh("cd /nope || exit 1\npgrep -f 'npm run watch'", { fail: 'Exit code 1\n(eval):cd:1: no such file or directory: /nope' }))
  await call($, sh('test -f f && ps -p 4242; ps -p 1', { out: `${PS}\n    1 ??         9:01.15 /sbin/launchd` }))
  expect(await listed($)).toEqual(['node server.js', 'npm run watch'])

  await call($, sh("pgrep -f 'npm run watch'; exit 0"))
  await call($, sh('kill 4242 && sleep 1 && ps -p 4242', { fail: `Exit code 1\n${PS}` }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a session on another tmux socket is not listed, and a command that talks to one settles no session', async ($, on) => {
  const sh = engine(on, [session('probe')])
  await call($, sh('tmux -L qa new-session -d -s other'))
  await call($, sh('tmux -S /tmp/qa.sock new -d -s other'))
  await call($, sh('tmux -L qa kill-server; tmux has-session -t probe', { err: 'error connecting to /private/tmp/tmux-501/qa (No such file or directory)' }))
  await call($, sh('tmux -L qa kill-session -t probe; tmux has-session -t probe', { err: "can't find session: probe" }))
  await call($, sh('tmux -L qa kill-server; tmux ls', { out: 'other: 1 windows (created Mon Nov 16 15:00:00 2026)', err: 'no server running on /private/tmp/tmux-501/qa' }))
  expect(await listed($)).toEqual(['probe'])

  await call($, sh('tmux capture-pane -p -S -50 -t probe; tmux kill-session -t probe; tmux has-session -t probe', { fail: "Exit code 1\ncan't find session: probe" }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a ps row opens with the pid, header or none, and a header is a line of column names only', async ($, on) => {
  const sh = engine(on, ['4242', '4243', '4244', '4245', '4246', '4247'].map(job))
  await call($, sh('ps -p 4242 -o pid= && echo "PID 4242 still running"', { out: '4242\nPID 4242 still running' }))
  await call($, sh('echo -n "server: "; ps -p 4243', { out: 'server:   PID TTY           TIME CMD\n 4243 ttys001    0:00.10 node 4243.js' }))
  await call($, sh('ps -p 4244', { out: `${PS}\n 4244 ??         0:00.02 grep --line-buffered PID app.log` }))
  await call($, sh('ps -o comm,pid -p 4245', { out: 'COMM               PID\nnpm exec @notion 4245' }))
  await call($, sh('ps -p 4246 || echo "PID 4246 is gone"', { out: 'PID 4246 is gone', err: '(eval):1: command not found: ps' }))
  await call(
    $,
    sh('test -f /tmp/go && ps -p 4247; ps aux | head -2', {
      out: 'USER               PID  %CPU %MEM      VSZ    RSS   TT  STAT STARTED      TIME COMMAND\nroot                 1   0.0  0.1 426948928  14496   ??  Ss   20Oct26   9:01.15 /sbin/launchd',
    }),
  )
  expect(await listed($, 'check')).toEqual(['ps -p 4242', 'ps -p 4243', 'ps -p 4244', 'ps -p 4245', 'ps -p 4246', 'ps -p 4247'])

  await call($, sh('ps -f -p 4242; ps -p 4243 -o pid=,command=', { out: '  UID   PID  PPID   C STIME   TTY           TIME CMD\n 4243 node 4243.js' }))
  expect(await listed($, 'check')).toEqual(['ps -p 4243', 'ps -p 4244', 'ps -p 4245', 'ps -p 4246', 'ps -p 4247'])
})

test('a silent check counts outside every block of its command, and not inside one, in a captured group, or past an exit in one', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("gone() (\n  pgrep -f 'npm run watch'\n)"))
  await call($, sh('left=$(\n  pgrep -f \'npm run watch\'\n)\necho "left: $left"', { out: 'left: 82110' }))
  await call($, sh("if [ ! -d web ]; then exit 1; fi; pgrep -f 'npm run watch'", SILENT))
  await call($, sh('while true; do\n  lsof -i :5173\n  break\ndone', SILENT))
  await call($, sh('case $MODE in\n  stop) pkill -f vite ;;\nesac\nlsof -i :5173', SILENT))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])

  await call($, sh("pkill -f 'npm run watch'; while pgrep -f 'npm run watch' > /dev/null; do sleep 0.5; done; pgrep -f 'npm run watch'", SILENT))
  await call($, sh('if [ -f .dev.pid ]; then kill "$(cat .dev.pid)"; rm .dev.pid; fi\nsleep 1\nlsof -i :5173', SILENT))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a silent check before a block, or after a function the command defines and calls, counts', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("pgrep -f 'npm run watch'; if [ $? -ne 0 ]; then echo gone; fi", { out: 'gone' }))
  await call($, sh('stop() { pkill -f "$1"; }; stop vite; sleep 1; lsof -i :5173 || { echo free; }', { out: 'free' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('the pid is the first number when what stands before the echo prints none, inside a subshell too, and never 0', async ($, on) => {
  const sh = engine(on)
  await call($, sh("pkill -f vite; npx vite > /tmp/vite.log 2>&1 & echo $!; sleep 2; curl -s -o /dev/null -w '%{http_code}' localhost:5173", { out: '5101\n200' }))
  await call(
    $,
    sh("npm run build > /tmp/build.log 2>&1 && npm start > /tmp/start.log 2>&1 & echo $!; sleep 5; curl -s -o /dev/null -w '%{http_code}' localhost:3000", {
      out: '5102\n200',
    }),
  )
  await call($, sh("node a.js > /tmp/a.log 2>&1 & sleep 3; echo $!; curl -s -o /dev/null -w '%{http_code}' localhost:3000", { out: '5103\n200' }))
  await call($, sh('(cd web && node b.js > /tmp/b.log 2>&1 & echo $!)', { out: '5104' }))
  await call($, sh('node c.js & pid="$!"; echo "$pid"', { out: '5105' }))
  await call($, sh('(node d.js &); echo $!', { out: '0' }))
  await call($, sh("make build; node e.js & echo $!; sleep 2; curl -s -o /dev/null -w '%{http_code}' localhost:3000", { out: '5107\n200' }))
  expect(await listed($, 'check')).toEqual([
    'ps -p 5101',
    'ps -p 5102',
    'ps -p 5103',
    'ps -p 5104',
    'ps -p 5105',
    "pgrep -f 'node d\\.js'",
    "pgrep -f 'node e\\.js'",
  ])
})

test('a temp folder is listed once however its path is printed again, and what lies inside it is not a folder made', async ($, on) => {
  const sh = engine(on)
  await call($, sh('d=$(mktemp -d); echo "$d"; ls -dF "$d"', { out: '/var/folders/zz/T/tmp.63gFJ7YtQy\n/var/folders/zz/T/tmp.63gFJ7YtQy/' }))
  await call($, sh('d=$(mktemp -d /tmp/qa.XXXXXX); echo "$d"; touch "$d/a.txt"; find "$d" -type f', { out: '/tmp/qa.m1WZ9y\n/tmp/qa.m1WZ9y/a.txt' }))
  await call(
    $,
    sh('d=$(mktemp -d -t report); echo "$d"; touch "$d/report.html"; ls "$d"/report.html', {
      out: '/var/folders/zz/T/report.m9zbzKHdoc\n/var/folders/zz/T/report.m9zbzKHdoc/report.html',
    }),
  )
  await call($, sh('d=$(mktemp -d /tmp/only.XXXXXX); touch "$d/a.txt"; find "$d" -type f', { out: '/tmp/only.Ab12Cd/a.txt' }))
  await call($, sh('d=$(mktemp -d /tmp/XXXXXX); echo $d', { out: '/tmp/a1B2c3' }))
  expect(await listed($)).toEqual(['/var/folders/zz/T/tmp.63gFJ7YtQy', '/tmp/qa.m1WZ9y', '/var/folders/zz/T/report.m9zbzKHdoc', '/tmp/a1B2c3'])
})

test('a comment is not read as a command: its & starts no job, its words settle nothing, and a check beside it still counts', async ($, on) => {
  const sh = engine(on, [SEEDED[2]])
  await call($, sh('# build & test\nnpm run build && npm test'))
  await call($, sh("# don't block the shell\nnpm run dev > /tmp/dev.log 2>&1 &  # lint & types run later\necho $!", { out: '5101' }))
  await call($, sh("[ -f /tmp/go ] &&\n# only when asked\npgrep -f 'npm run watch'", SILENT))
  await call($, sh("pkill -f 'npm run watch' # verify later with: sleep 1; pgrep -f 'npm run watch'"))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'npm run watch'", 'ps -p 5101'])

  await call($, sh("# it's dead by now\nkill 5101; sleep 1; ps -p 5101 # expect no row", { fail: `Exit code 1\n${PS}` }))
  await call($, sh("pgrep -f 'npm run watch' # should print nothing", SILENT))
  await call($, sh('curl -s http://localhost:3000/#top; echo "# not a comment & not a job"', { out: '# not a comment & not a job' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a backslash at a line end joins the lines into one command, named and read whole', async ($, on) => {
  const sh = engine(on, [SEEDED[0], SEEDED[1], SEEDED[2]])
  await call($, sh('nohup python3 worker.py \\\n  --queue default \\\n  > /tmp/worker.log 2>&1 &'))
  await call($, sh("tmux new-session -d \\\n  -s probe 'claude'"))
  await call($, sh('mkdir -p \\\n  /tmp/qa-run'))
  await call($, sh('ps -p 4242 \\\n  | head -1', { out: PS }))
  expect(await listed($)).toEqual(['node server.js', 'npm run dev', 'npm run watch', 'python3 worker.py --queue default', 'probe', '/tmp/qa-run'])

  await call($, sh("pgrep \\\n  -f 'npm run watch'", SILENT))
  await call($, sh('lsof -nP \\\n  -iTCP:5173 -sTCP:LISTEN', SILENT))
  expect(await listed($)).toEqual(['node server.js', 'python3 worker.py --queue default', 'probe', '/tmp/qa-run'])
})

test('a command the shell could not parse ran nothing, and one that ended on a signal or a missing tool may not have reached its check', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("pkill -f 'npm run watch'; sleep 1; pgrep -f 'npm run watch'; echo \"it's gone", { fail: 'Exit code 1\n(eval):1: unmatched "' }))
  await call($, sh('lsof -i :5173; fi', { fail: "Exit code 1\n(eval):1: parse error near `fi'" }))
  await call($, sh('node x.js &\necho started; done', { fail: "Exit code 1\n(eval):2: parse error near `done'" }))
  await call($, sh("sleep 30; pgrep -f 'npm run watch'", { fail: 'Exit code 143' }))
  await call($, sh('sleep 30; lsof -i :5173', { fail: 'Exit code 137' }))
  await call($, sh("pgrep -f 'npm run watch'; jq . package.json", { fail: 'Exit code 127\n(eval):1: command not found: jq' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])
})

test('tmux: no server counts only for the default socket gone, however another socket is spelled, and an earlier part’s message drops nothing made after it', async ($, on) => {
  const sh = engine(on, [session('probe')])
  await call($, sh('tmux -uL qa kill-server; tmux has-session -t probe', { err: 'no server running on /private/tmp/tmux-501/qa' }))
  await call(
    $,
    sh('if ! tmux -L qa has-session -t web 2>&1; then echo down; fi; tmux has-session -t probe && echo up', {
      out: 'no server running on /private/tmp/tmux-501/qa\ndown\nup',
    }),
  )
  await call($, sh('(tmux -L qa kill-session -t probe); tmux has-session -t probe', { err: "can't find session: probe" }))
  await call($, sh("tmux has-session -t 'probe'", { fail: 'Exit code 1\nerror connecting to /private/tmp/tmux-501/default (Permission denied)' }))
  await call($, sh('tmux ls', { fail: 'Exit code 1\nerror connecting to /private/tmp/tmux-501/default (Operation not permitted)' }))
  await call($, sh('TMUX_TMPDIR=/tmp/qa-tmux tmux kill-server; tmux has-session -t probe', { err: 'no server running on /tmp/qa-tmux/tmux-501/default' }))
  await call($, sh('tmux -uL qa new-session -d -s other'))
  await call($, sh('tmux -f conf -L qa new -d -s other'))
  expect(await listed($)).toEqual(['probe'])

  await call($, sh("tmux kill-session -t web; tmux new-session -d -s web 'npm run dev'; tmux has-session -t web && echo up", { out: 'up', err: "can't find session: web" }))
  await call($, sh('ls -d /tmp/w2; mkdir -p /tmp/w2; ls -d /tmp/w2', { out: '/tmp/w2', err: 'ls: /tmp/w2: No such file or directory' }))
  expect(await listed($)).toEqual(['probe', 'web', '/tmp/w2'])
})

test('a pgrep that finds only pids already listed settles the entries of that text with no pid, and a pid not listed settles nothing', async ($, on) => {
  const sh = engine(on)
  await call($, sh('npm run dev > /tmp/dev.log 2>&1 &'))
  await call($, sh("pkill -f 'npm run dev'; sleep 1; npm run dev > /tmp/dev.log 2>&1 & echo $!", { out: '5102' }))
  await call($, sh('node server.js &'))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'npm run dev'", 'ps -p 5102', "pgrep -f 'node server\\.js'"])

  await call($, sh("pgrep -f 'npm run dev'", { out: '5102' }))
  await call($, sh("pgrep -f 'node server'", { out: '7777' }))
  await call($, sh("pgrep -fl 'node|npm'", { out: '5102 npm run dev\n7777 node server.js' }))
  expect(await listed($, 'check')).toEqual(['ps -p 5102', "pgrep -f 'node server\\.js'"])
})

test('a label printed with no line break before a check hides its answer, so the check settles nothing', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("printf 'watch pid: '; pgrep -f 'npm run watch'", { out: 'watch pid: 5001' }))
  await call($, sh('echo -n "port 5173 held by: "; lsof -ti:5173', { out: 'port 5173 held by: 5001' }))
  await call($, sh("printf 'listening: '; lsof -i :5173", { out: 'listening: COMMAND  PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\nnode    4242 kevin  21u  IPv6    0x1      0t0  TCP *:5173 (LISTEN)' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])

  await call($, sh("printf 'checking\\n'; pgrep -f 'npm run watch'", { fail: 'Exit code 1\nchecking' }))
  expect(await listed($)).toEqual(['npm run dev'])
})

test('a heredoc mark inside quotes opens no heredoc, and a quote inside a body closes none', async ($, on) => {
  const sh = engine(on)
  await call($, sh('grep -n "<<EOF" scripts/up.sh\nmkdir -p /tmp/qa-run\ntmux new-session -d -s probe\ncat > /tmp/qa-run/x <<EOF\nhello\nEOF'))
  await call($, sh("echo 'usage: tool <<EOF'; node server.js &\ncat <<EOF\ndon't & stop\nEOF\nnpm run watch &"))
  expect(await listed($)).toEqual(['/tmp/qa-run', 'probe', 'node server.js', 'npm run watch'])
})

test('a heredoc inside a quoted command substitution hides its body, quotes in it and all', async ($, on) => {
  const sh = engine(on)
  await call($, sh('git commit -q -m "$(cat <<\'EOF\'\nfix: rename the "Save & Close" button\n\nCo-Authored-By: A <a@b.c>\nEOF\n)"'))
  await call($, sh('curl -s -X POST localhost:59999/teams -d "$(cat <<\'EOF\'\n{"name": "R&D", "owner": "ops"}\nEOF\n)"', { fail: 'Exit code 7' }))
  await call($, sh('gh pr create --title t --body "$(cat <<EOF\n## Why\nIt said "start & stop" twice.\nEOF\n)" && npm run watch &'))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('a test command that fails on a missing operand ran what stood before it, unlike a command the shell could not parse', async ($, on) => {
  const sh = engine(on, [SEEDED[0]])
  await call($, sh('sleep 47 > /dev/null 2>&1 &\nsleep 1\n[ $(lsof -ti :59123) != "" ] && echo listening', { fail: 'Exit code 2\n(eval):3: parse error: condition expected: !=' }))
  await call($, sh('ps -p 4242; [ $(lsof -ti :59123) = "" ] && echo "port free"', { fail: 'Exit code 2\n  PID TTY           TIME CMD\n(eval):1: parse error: condition expected: =' }))
  expect(await listed($)).toEqual(['sleep 47'])
})

test('the line that closes a heredoc is no command: a job started after it keeps the pid it echoes', async ($, on) => {
  const sh = engine(on)
  await call(
    $,
    sh("cat > /tmp/qa-server.py <<'EOF'\nimport http.server\nEOF\npython3 /tmp/qa-server.py > /tmp/qa-server.log 2>&1 &\necho $!\nsleep 1\ncurl -s -o /dev/null -w '%{http_code}\\n' localhost:8765", {
      out: '21544\n200',
    }),
  )
  expect(await listed($, 'check')).toEqual(['ps -p 21544'])
  await call($, sh('kill 21544; sleep 1; ps -p 21544', { fail: 'Exit code 1\n  PID TTY           TIME CMD' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a block opened on the same line as an outer do or then is counted, so a check after both still counts', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("for p in 5173 5174; do if lsof -i :$p >/dev/null; then echo \"$p busy\"; fi; pgrep -f 'npm run watch'; done", { fail: 'Exit code 1' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])
  await call($, sh("for p in 5173 5174; do if lsof -i :$p >/dev/null; then echo \"$p busy\"; fi; done; pgrep -f 'npm run watch'", { fail: 'Exit code 1' }))
  await call($, sh('if true; then if false; then echo no; fi; fi; lsof -i :5173', { fail: 'Exit code 1' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a printf whose format ends in a line break glues nothing, whatever arguments follow it', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh("printf '== %s ==\\n' \"port 5173\"; lsof -i :5173", { fail: 'Exit code 1\n== port 5173 ==' }))
  await call($, sh("printf 'watch: %s' \"$(date +%a)\"; pgrep -f 'npm run watch'", { out: 'watch: Wed5001' }))
  expect(await listed($)).toEqual(['npm run watch'])
})

test('tmux: no server counts where the path of the default socket holds a space', async ($, on) => {
  const sh = engine(on, [session('probe'), session('other')])
  await call($, sh('tmux has-session -t probe', { fail: 'Exit code 1\nno server running on /Users/me/Library/Application Support/tmux/tmux-501/default' }))
  expect(await listed($)).toEqual(['other'])
  await call($, sh('tmux ls', { fail: 'Exit code 1\nerror connecting to /Users/me/Library/Application Support/tmux/tmux-501/default (No such file or directory)' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a check after the kill settles what the command started, though the same tool stood before it with nothing to say', async ($, on) => {
  const sh = engine(on)
  await call(
    $,
    sh("tmux kill-session -t qa 2>/dev/null; tmux new-session -d -s qa -x 120 -y 40; tmux send-keys -t qa 'npm test' Enter; sleep 1; tmux kill-session -t qa; tmux has-session -t qa", {
      fail: "Exit code 1\ncan't find session: qa",
    }),
  )
  await call(
    $,
    sh('tmux new-session -d -s api; tmux new-session -d -s web; tmux kill-session -t api; tmux kill-session -t web; tmux has-session -t api; tmux has-session -t web', {
      fail: 'Exit code 1\nno server running on /private/tmp/tmux-501/default',
    }),
  )
  await call($, sh("pgrep -f 'node server.js'; node server.js > /tmp/s.log 2>&1 & sleep 1; kill %1; sleep 1; pgrep -f 'node server.js'", { fail: 'Exit code 1' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  await call($, sh('tmux kill-session -t qa; tmux new-session -d -s qa; tmux has-session -t qa', { err: "can't find session: qa" }))
  expect(await listed($)).toEqual(['qa'])
})

test('a pgrep that does not print the job its own command just started and echoed cannot see that text, and settles nothing', async ($, on) => {
  const sh = engine(on, [{ id: 'w', at: 0, cwd: '/repo', kind: 'process', handle: 'python3 worker.py' }])
  await call($, sh('python3 worker.py & echo $!; sleep 1; pgrep -f "python3 worker.py"', { fail: 'Exit code 1\n16918' }))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'python3 worker\\.py'", 'ps -p 16918'])
})

test('a line of plain words, or a kill fed by a pipe, prints no number before the job: the echoed pid is still the first', async ($, on) => {
  const sh = engine(on)
  await call(
    $,
    sh('echo "Starting dev server..."; npm run dev > /tmp/dev.log 2>&1 & echo $!; sleep 3; curl -s -o /dev/null -w "%{http_code}\\n" http://localhost:5173', {
      out: 'Starting dev server...\n51234\n200',
    }),
  )
  await call(
    $,
    sh('lsof -ti:3000 | xargs kill -9 2>/dev/null; node api.js > /tmp/api.log 2>&1 & echo $!; sleep 3; curl -s -o /dev/null -w "%{http_code}\\n" http://localhost:3000', { out: '51300\n200' }),
  )
  await call($, sh('echo "4000"; node worker.js > /tmp/w.log 2>&1 & echo $!; sleep 1; curl -s -o /dev/null -w "%{http_code}\\n" http://localhost:4000', { out: '4000\n51400\n200' }))
  expect(await listed($, 'check')).toEqual(['ps -p 51234', 'ps -p 51300', "pgrep -f 'node worker\\.js'"])
})

test('a complaint of the shell that stops the command leaves a silent check after it unrun', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2]])
  await call($, sh('for f in /tmp/zz-nomatch-*.pid; do kill "$(cat "$f")"; rm "$f"; done; lsof -i :5173', { fail: 'Exit code 1\n(eval):1: no matches found: /tmp/zz-nomatch-*.pid' }))
  await call($, sh('name=WATCH; echo "stopping ${name,,}"\npgrep -f "npm run watch"', { fail: 'Exit code 1\n(eval):1: bad substitution' }))
  await call($, sh('set -u\nkill $WATCH_PID\nsleep 1\npgrep -f "npm run watch"', { fail: 'Exit code 1\n(eval):2: WATCH_PID: parameter not set' }))
  await call($, sh('kill "${WATCH_PID:?must be set}"; lsof -i :5173', { fail: 'Exit code 1\n(eval):1: WATCH_PID: must be set' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch'])

  await call($, sh('timeout 5 true; pgrep -f "npm run watch"', { fail: 'Exit code 1\n(eval):1: command not found: timeout' }))
  await call($, sh('wc -l < /nope/in.txt; lsof -i :5173', { fail: 'Exit code 1\n(eval):1: no such file or directory: /nope/in.txt' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('a check that ends a call that did not fail found something, however its answer is glued to what stood before', async ($, on) => {
  const sh = engine(on, [SEEDED[1], SEEDED[2], SEEDED[3]])
  const rows = 'COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\nnode    12808 me   23u  IPv4 0x1      0t0  TCP localhost:5173 (LISTEN)'
  await call($, sh('curl -s localhost:5173/health; lsof -i :5173', { out: `{"ok":true}${rows}` }))
  await call($, sh("curl -s -o /dev/null -w '%{http_code}' localhost:5173/health; lsof -i :5173; echo checked", { out: `200${rows}\nchecked` }))
  await call($, sh('cat .nvmrc; lsof -ti:5173', { out: 'v2012808' }))
  await call($, sh('curl -s localhost:5173/health; pgrep -f "npm run watch"', { out: '{"ok":true}5001' }))
  await call($, sh('print -n "pids: "; pgrep -f "npm run watch"; echo', { out: 'pids: 5001' }))
  await call($, sh('ssh build-box tmux ls; tmux has-session -t probe', { err: 'no server running on /tmp/tmux-1000/default' }))
  expect(await listed($)).toEqual(['npm run dev', 'npm run watch', 'probe'])
})

test('a pid that may hide at the end of another line keeps the entry with no pid: pgrep may have printed more than the listed pids', async ($, on) => {
  const sh = engine(on, [
    { id: 'w', at: 0, cwd: '/repo', kind: 'process', handle: 'node idle.js --worker' },
    { id: 's', at: 0, cwd: '/repo', kind: 'process', handle: 'node idle.js --server', pid: '30479' },
  ])
  await call($, sh('curl -s localhost:18765/health; pgrep -f "node idle"', { out: '{"status":"ok"}30478\n30479' }))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'node idle\\.js --worker'", 'ps -p 30479'])
})

test('a job is named by its command: not by the keyword it stands behind, nor by where its input comes from', async ($, on) => {
  const sh = engine(on)
  await call($, sh('nohup sleep 48 > /dev/null 2>&1 < /dev/null &'))
  await call($, sh('if ! lsof -i :3000 >/dev/null; then npm run dev > /tmp/dev.log 2>&1 & fi'))
  await call($, sh('for p in 3001 3002; do node worker.js $p & done'))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'sleep 48'", "pgrep -f 'npm run dev'", "pgrep -f 'node worker\\.js \\$p'"])
})

test('tmux: a command that sets TMUX_TMPDIR in a statement of its own starts its session on another server, and records none', async ($, on) => {
  const sh = engine(on)
  await call($, sh('export TMUX_TMPDIR=/tmp/qa-tmux; mkdir -p /tmp/qa-tmux; tmux new-session -d -s probe'))
  expect(await listed($)).toEqual(['/tmp/qa-tmux'])
})

test('tmux: a session started as the last word of a subshell is named without the paren that closes it', async ($, on) => {
  const sh = engine(on)
  await call($, sh('(cd /tmp && tmux new-session -d -s web)'))
  expect(await listed($, 'check')).toEqual(["tmux has-session -t 'web'"])
})

test('a ps whose format has no pid column says nothing of its pid, whatever header another ps prints', async ($, on) => {
  const sh = engine(on, [SEEDED[0], { id: 'x', at: 0, cwd: '/repo', kind: 'process', handle: 'node old.js', pid: '99999' }])
  await call($, sh('ps -p 4242 -o command=; ps -p 99999', { fail: 'Exit code 1\nnode server.js\n  PID TTY           TIME CMD' }))
  expect(await listed($)).toEqual(['node server.js'])
})

test('a ps behind && is answered by the plain header, which a ps with a format of its own never prints', async ($, on) => {
  const sh = engine(on, [SEEDED[0]])
  const launchd = '0:01.00 /sbin/launchd'
  await call(
    $,
    sh('kill 4242 && ps -p 4242; ps -ef | head -3', {
      out: `  UID   PID  PPID   C STIME   TTY           TIME CMD\n    0     1     0   0  9:00AM ??         ${launchd}`,
      err: '(eval):kill:1: kill 4242 failed: operation not permitted',
    }),
  )
  await call($, sh('kill 4242 && ps -p 4242; ps -p 1 | head -3', { out: `  PID TTY           TIME CMD\n    1 ??         ${launchd}`, err: '(eval):kill:1: kill 4242 failed: operation not permitted' }))
  expect(await listed($)).toEqual(['node server.js'])

  await call($, sh('kill 4242 && sleep 1 && ps -p 4242; ps aux | grep "node server" | grep -v grep', { out: '  PID TTY           TIME CMD' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
})

test('an echo of the pid that is captured, piped on, placed before the job or glued to a label gives the entry no pid', async ($, on) => {
  const sh = engine(on)
  const code = "curl -s -o /dev/null -w '%{http_code}\\n' localhost:3000"
  await call($, sh(`PID=$(nohup node server.js > /dev/null 2>&1 & echo $!); echo "started $PID"; sleep 2; ${code}`, { out: 'started 51234\n200' }))
  await call($, sh(`npm run dev > /tmp/dev.log 2>&1 & printf 'pid: '; echo $!; sleep 2; ${code}`, { out: 'pid: 51300\n200' }))
  await call($, sh('PID=$(cat /tmp/w.pid); echo $PID; kill $PID; node worker.js > /tmp/w.log 2>&1 & PID=$!; echo $PID > /tmp/w.pid', { out: '4242' }))
  await call($, sh(`node api.js > /tmp/api.log 2>&1 & echo $! | tee /tmp/api.pid > /dev/null; sleep 1; ${code}`, { out: '200' }))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'node server\\.js'", "pgrep -f 'npm run dev'", "pgrep -f 'node worker\\.js'", "pgrep -f 'node api\\.js'"])
})

test('the pid is kept where a tee prints it on, and where the variable a capture filled is echoed', async ($, on) => {
  const sh = engine(on)
  await call($, sh('nohup npm start > /dev/null 2>&1 & echo $! | tee /tmp/server.pid', { out: '5101' }))
  await call($, sh('PID=$(nohup npm run watch > /tmp/w.log 2>&1 & echo $!); echo $PID', { out: '5151' }))
  expect(await listed($, 'check')).toEqual(['ps -p 5101', 'ps -p 5151'])
})

test('tmux: a session on the default server is recorded beside one the same command starts on another socket', async ($, on) => {
  const sh = engine(on)
  await call($, sh('tmux -L qa new -d -s a; tmux new -d -s b'))
  expect(await listed($)).toEqual(['b'])
})

test('the pid written to a file and printed back by cat is kept', async ($, on) => {
  const sh = engine(on)
  await call($, sh('nohup python3 worker.py > ../worker.log 2>&1 &\necho $! > ../worker.pid\ncat ../worker.pid', { out: '37495' }))
  expect(await listed($, 'check')).toEqual(['ps -p 37495'])
})

test('tmux ls: a session whose line is glued behind a label or a body is still listed', async ($, on) => {
  const sh = engine(on, [session('build'), session('dev')])
  const at = '1 windows (created Wed Dec 23 12:00:00 2026)'
  await call($, sh("printf 'sessions: '; tmux ls", { out: `sessions: build: ${at}\ndev: ${at}` }))
  expect(await listed($)).toEqual(['build', 'dev'])
  await call($, sh('curl -s localhost:3000/health; tmux ls', { out: `{"status":"ok"}build: ${at}\nweb-dev: ${at}` }))
  expect(await listed($)).toEqual(['build'])
})

test('mktemp -t: a file inside the folder, named as the folder was asked to be, is not taken for the folder', async ($, on) => {
  const sh = engine(on)
  await call($, sh('d=$(mktemp -d -t build); make > "$d/build.log" 2>&1; echo "$d/build.log"', { out: '/var/folders/mg/x1/T/build.TDL1EL7TO1/build.log' }))
  expect(await listed($)).toEqual(['Nothing unsettled.'])
  await call($, sh('mktemp -d -t build', { out: '/var/folders/mg/x1/T/build.TDL1EL7TO1' }))
  expect(await listed($)).toEqual(['/var/folders/mg/x1/T/build.TDL1EL7TO1'])
})

test('a heredoc is one still where its opening line holds a whole string with a substitution in it, or the end of a longer string', async ($, on) => {
  const sh = engine(on)
  await call($, sh('cd "$(git rev-parse --show-toplevel)" && python3 - <<\'EOF\'\na, b = {1, 2}, {2, 3}\nprint(sorted(a & b))\nEOF', { out: '[2]' }))
  await call($, sh('echo "js files: $(ls *.js | wc -l)"; python3 - <<\'EOF\'\nmask = 6\nprint("odd tiles: %d" % (mask & 3))\nEOF', { out: 'js files:        1\nodd tiles: 2' }))
  await call($, sh('git commit -q -m "one\n\ntwo" && cat > n.md <<\'EOF\'\nQ & A\nEOF'))
  await call($, sh("awk '\n{ print $1 }\n' in.txt && cat > n.md <<'EOF'\nSave & close\nEOF"))
  expect(await listed($)).toEqual(['Nothing unsettled.'])

  const code = "curl -s -o /dev/null -w '%{http_code}\\n' localhost:3000"
  await call($, sh(`cd "$(git rev-parse --show-toplevel)" && cat > s.js <<'EOF'\nconsole.log(5 & 3)\nEOF\nnode s.js > n.log 2>&1 &\necho $!; sleep 1; ${code}`, { out: '75562\n200' }))
  expect(await listed($, 'check')).toEqual(['ps -p 75562'])
})

test('a command before the job that prints nothing, a path or a version, or runs in the background with it, leaves the echoed pid the first number', async ($, on) => {
  const sh = engine(on)
  const code = "curl -s -o /dev/null -w '%{http_code}\\n' localhost:3000"
  await call($, sh(`cp .env.example .env\nnode a.js > a.log 2>&1 &\necho $!\nsleep 1\n${code}`, { out: '56599\n200' }))
  await call($, sh(`npm run build &&\nnode b.js > b.log 2>&1 &\necho $!\nsleep 1\n${code}`, { out: '56600\n200' }))
  await call($, sh(`git --version; node c.js > c.log 2>&1 & echo $!; sleep 1; ${code}`, { out: 'git version 2.50.1\n56601\n200' }))
  await call($, sh(`pwd; node d.js > d.log 2>&1 & echo $!; sleep 1; ${code}`, { out: '/repo\n56602\n200' }))
  await call($, sh(`[ -f e.log ] && rm e.log\nif lsof -ti :3000 >/dev/null; then echo busy; exit 1; fi\nnode e.js > e.log 2>&1 &\necho $!\nsleep 1\n${code}`, { out: '56603\n200' }))
  await call($, sh(`cp a.txt b.txt; wc -l < a.txt; node f.js > f.log 2>&1 & echo $!; sleep 1; ${code}`, { out: '      12\n56604\n200' }))
  expect(await listed($, 'check')).toEqual(['ps -p 56599', 'ps -p 56600', 'ps -p 56601', 'ps -p 56602', 'ps -p 56603', "pgrep -f 'node f\\.js'"])
})

test('the path of a folder mktemp made, echoed before the job, is no number: the echoed pid is still the first', async ($, on) => {
  const sh = engine(on)
  await call($, sh("D=$(mktemp -d /tmp/tlw.XXXXXX); echo $D; cd $D; python3 /tmp/srv.py > log 2>&1 & echo $!; sleep 1; curl -s -o /dev/null -w '%{http_code}\\n' localhost:3000", { out: '/tmp/tlw.FnJa8F\n87981\n200' }))
  expect(await listed($, 'check')).toEqual(['ps -p 87981', "ls -d '/tmp/tlw.FnJa8F'"])
})

test('the pid file is found where its name ends at a `;`, a `)` or a quote, is appended to, or is written from the variable that holds the pid', async ($, on) => {
  const sh = engine(on)
  await call($, sh('node a.js > a.log 2>&1 & echo $! > app.pid; cat app.pid', { out: '85958' }))
  await call($, sh('node b.js > b.log 2>&1 & echo $! > "b.pid"; sleep 0.3; cat b.pid', { out: '85959' }))
  await call($, sh('node c.js > c.log 2>&1 & echo $! >> pids; cat pids', { out: '85960' }))
  await call($, sh('(node d.js > d.log 2>&1 & echo $! > d.pid); sleep 0.5; cat d.pid', { out: '85961' }))
  await call($, sh('node e.js > e.log 2>&1 &\nPID=$!\necho $PID > e.pid\ncat e.pid', { out: '85962' }))
  expect(await listed($, 'check')).toEqual(['ps -p 85958', 'ps -p 85959', 'ps -p 85960', 'ps -p 85961', 'ps -p 85962'])
})

test('an input redirection inside a substitution or a string stays in the job’s name: only the job’s own is dropped', async ($, on) => {
  const sh = engine(on)
  await call($, { ...sh('W=/tmp/qa\nuntil [ "$(wc -l < $W/w.log)" -ge 3 ]; do sleep 1; done\ntail -6 $W/w.log'), run_in_background: true })
  await call($, sh('tail -n $(wc -l < n.txt) -f app.log < /dev/null &'))
  expect(await listed($, 'check')).toEqual(["pgrep -f 'until \\[ \"\\$\\(wc -l < \\$W/w\\.log\\)\" -ge 3 \\]'", "pgrep -f 'tail -n \\$\\(wc -l < n\\.txt\\) -f app\\.log'"])
})

test('an echo that opens with plain words prints a line of them, whatever it fills in after: the pid echoed behind it is still the first number', async ($, on) => {
  const sh = engine(on)
  const code = "curl -s -o /dev/null -w '%{http_code}\\n' localhost:3000"
  await call($, sh(`echo "js files: $(ls *.js | wc -l)"; node a.js > a.log 2>&1 & echo $!; sleep 1; ${code}`, { out: 'js files:        1\n75562\n200' }))
  await call($, sh(`echo "Starting on port $PORT..."; node b.js > b.log 2>&1 & echo $!; sleep 1; ${code}`, { out: 'Starting on port 3000...\n75563\n200' }))
  await call($, sh(`echo "$(wc -l < a.txt)"; node c.js > c.log 2>&1 & echo $!; sleep 1; ${code}`, { out: '12\n75564\n200' }))
  await call($, sh(`N=3; echo $N; node d.js > d.log 2>&1 & echo $!; sleep 1; ${code}`, { out: '3\n75565\n200' }))
  expect(await listed($, 'check')).toEqual(['ps -p 75562', 'ps -p 75563', "pgrep -f 'node c\\.js'", "pgrep -f 'node d\\.js'"])
})
