import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Entry } from '../types'

type Thing = Pick<Entry, 'kind' | 'handle' | 'pid' | 'port'>
type Part = { text: string; before: string; after: string }
type Draft = Thing & { part: number }
type Receipt = { part: number; clears: (x: Thing) => boolean }

const PANE = 'teardown'
const TITLE = 'Teardown ledger'
const KEY = 'entries'
const DAY = 86_400_000
const KIND = { process: 'process', tmux: 'tmux session', dir: 'temp folder' } as const
// A `#` that opens a word starts a comment; read in one pass with the quotes, an apostrophe in it opens none.
const QUOTED = /'[^']*'|"(?:[^"\\]|\\.)*"|(?<![^\s;&|(])#.*/g
const PORT = /(?:--port[=\s]|\bPORT=|localhost:|127\.0\.0\.1:|0\.0\.0\.0:|http\.server\s)(\d{2,5})\b/
const TMP = /^(?:\/private)?\/tmp\/[^$*?`]+$/
// The line names the socket: another server's absence, or a socket the caller may not open, says nothing of this one's sessions.
const NO_SERVER = /^(?:no server running on .+\/default|error connecting to .+\/default \(No such file or directory\))$/
// The path a message names, whole: `/tmp/qa-run` missing says nothing of `/tmp` or `/tmp/qa`.
const NO_FILE = /^(?:ls|stat): (?:cannot \w+ )?['‘]?(.+?)['’]?: (?:stat: )?No such file or directory$/
// A keyword that opens a block the shell may skip; a `{` group, a function body and any `(` are counted beside it.
const OPENS = /^(?:[({\s!]|(?:then|else|do|time)\s|(?:\w+=)?\$\()*(?:if|while|until|for|case|select)(?:\s|$)/
// What zsh says of one command before going on to the next. Any other complaint of its own ends the call there.
const GOES_ON = /^\(eval\):\d+: (?:command not found: |no such file or directory: |permission denied: |is a directory: |file exists: |parse error: condition expected)/
const LSOF = /^(?:-[nPt]+|-[nPt]*i(?:(?:tcp|udp)?:\d+)?|(?:tcp|udp)?:\d+|-stcp:listen)$/i

// Only redraws the readers: the ledger is read from the store at each draw, because
// a desktop session starts in a spare folder and gets its real cwd afterwards.
const tick = atom({ plugin: 'teardown-ledger', key: 'tick' } as const, 0, { shape: 'tick-1' })
const armed = atom({ plugin: 'teardown-ledger', key: 'armed' } as const, false, { shape: 'armed-1' })

// A heredoc's body is its program's input: an `&` in it is Python's or awk's, not a shell job.
const BODY = '\0'
const NOTE = '\x01'
const JOIN = '\x02'
const HEREDOC = /((?<!<)<<-?\s*\\?(['"]?)([\w.-]+)\2.*\n)((?:.*\n)*?[ \t]*\3[ \t]*)(?=\n|$)/g

// A `<<` in a comment or a plain quoted string is text. Inside double quotes only `$(` reopens the shell, as in `-m "$(cat <<'EOF'`.
const isText = (before: string) => {
  const open = before.replace(QUOTED, q => (q.startsWith('#') ? NOTE : ''))
  return open.endsWith(NOTE) || /'[^']*$|"(?:[^"$]|\$(?!\())*$/.test(open)
}

// Bodies go first: a quote inside one pairs with nothing, and the quotes around `"$(cat <<EOF ... )"` then close over it.
const mask = (s: string) => {
  let out = s
  HEREDOC.lastIndex = 0
  for (let m = HEREDOC.exec(out); m !== null; m = HEREDOC.exec(out)) {
    const [all, head = '', , , body = ''] = m
    if (isText(out.slice(0, m.index))) HEREDOC.lastIndex = m.index + 2
    else out = out.slice(0, m.index) + head + body.replace(/[^\n]/g, BODY) + out.slice(m.index + all.length)
  }
  return out.replace(QUOTED, q => (q.startsWith('#') ? NOTE : '_').repeat(q.length)).replace(/\\\n/g, JOIN + JOIN)
}

const split = (command: string): Part[] => {
  const masked = mask(command)
  // A comment is cut out of what a part reads, and a backslash with its line break is the one space it stands for.
  const clean = masked.split('').map((ch, i) => (ch === NOTE ? ' ' : ch === JOIN ? JOIN : command[i])).join('')
  const cut = (to: number) => clean.slice(from, to).replace(/\s*\x02+\s*/g, ' ').trim()
  const parts: Part[] = []
  let from = 0
  let before = ''
  // A body line is no command: a `pgrep` or `tmux new-session` written into a script has not run.
  const push = (to: number, after: string) => {
    if (!masked.slice(from, to).includes(BODY)) parts.push({ text: cut(to), before, after })
  }
  for (const m of masked.matchAll(/\d*>&\d*|&>|\|&|\|\||&&|[;\n|&]/g)) {
    if (m[0].includes('>')) continue
    // `&&` and then a line break: what follows still hangs on the `&&`.
    const isBlank = cut(m.index) === ''
    if (!isBlank) push(m.index, m[0])
    from = m.index + m[0].length
    if (!isBlank || m[0] !== '\n') before = m[0]
  }
  push(command.length, '')
  return parts.filter(p => p.text !== '')
}

// A quoted value may hold spaces: cut at the first, the rest of a secret becomes the job's stored name.
const SET = String.raw`\w+=(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s'"])*`
const LEAD = new RegExp(`^(?:(?:${SET}|nohup|exec|setsid)\\s+)+`)
const SETUP = new RegExp(`^(?:(?:cd|export|source|set|\\.)\\s|${SET}$)`)
// Prints no number of its own: nothing at all, only into a file or a variable, or a path or a version.
const QUIET = /^(?:sleep|disown|(?:xargs\s+)?kill|pkill|rm|mkdir|touch|true|:|cp|mv|chmod|unset|trap|exit|pwd|test|\[\[?|for|fi|done)(?:\s|$)|^\w+=\$\([^()]*\)$|^\S+\s+(?:--version|-[vV])$|\s(?:1?>>?|&>)\s*[^&\s]/
// The word that opens or carries on a block: `then echo busy` prints what `echo busy` prints.
const BLOCK = /^(?:[({!\s]|(?:if|then|elif|else|while|until|do)\s)+/
const GLUES = /^(?:(?:echo|print)\s+-\w*n|printf\s+(?!(?:'[^']*\\n'|"[^"]*\\n"|\S*\\n)(?:\s|$)))/
// It opens with a letter or a sign, so the line is no bare number whatever the shell fills in after.
const WORDS = /^echo\s+(?!-)[^$`\\\n]*[^\s\d$`\\'"][^`\\\n]*$/

const words = (text: string) => (text.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map(w => w.replace(/^(['"])(.*)\1$/, '$2'))

const tidy = (text: string) =>
  text
    // Only the job's own input goes: a `<` inside a substitution or a string is part of its command line.
    .replace(/\$\([^()]*\)|'[^']*'|"[^"]*"|\s<(?![<(])\s*\S+/g, m => (/^\s/.test(m) ? '' : m))
    .replace(/\s(?:\d*>>?|&>)\s*\S+|\s\d*>&\d+/g, '')
    .replace(/^(?:[({\s]|(?:then|do|else)\s)+|[)}\s]+$/g, '')
    .replace(LEAD, '')

// macOS spells one temp folder two ways.
const bare = (path: string) => path.replace(/^\/private(?=\/(?:tmp|var)\/)/, '').replace(/\/+$/, '')

// Another socket is another server: its sessions, and its having no server, say nothing of the default one's.
const ELSEWHERE = /\btmux(?:\s+-\w*[cfT]\s+\S+|\s+-[2CDlNuUv]+)*\s+-\w*[LS]|\bTMUX_TMPDIR=/

const spawned = (command: string, parts: readonly Part[], isBackground: boolean, lines: readonly string[]): Draft[] => {
  const found: Draft[] = []
  const jobs: Draft[] = []
  const job = (p: Part, part: number) => {
    const port = PORT.exec(p.text)?.[1]
    jobs.push({ kind: 'process', handle: tidy(p.text), part, ...(port !== undefined && { port }) })
  }
  const isAwaited = parts.some(p => /^wait(?![\w-])/.test(p.text))

  parts.forEach((p, part) => {
    const w = words(p.text)
    if (p.after === '&' && !isAwaited) job(p, part)
    if (w[0] === 'tmux' && !ELSEWHERE.test(mask(p.text)) && !parts.some(q => /\bTMUX_TMPDIR=/.test(mask(q.text))) && (w.includes('new-session') || w.includes('new'))) {
      const name = w.includes('-s') ? w[w.indexOf('-s') + 1]?.replace(/[)}]+$/, '') : undefined
      if (name !== undefined && !name.includes('$')) found.push({ kind: 'tmux', handle: name, part })
    }
    if (w[0] === 'mkdir') {
      for (const arg of w.slice(1)) if (TMP.test(arg)) found.push({ kind: 'dir', handle: arg.replace(/\/+$/, ''), part })
    }
    if (/\bmktemp\b.*\s-\w*d\w*\b/.test(p.text)) {
      const prefix = /(\/\S*?)X{3,}/.exec(p.text)?.[1]
      // `-t NAME`: macOS makes NAME.random, GNU fills the X's NAME ends in; both under a temp root, where a project's NAME.json is not.
      const [, stem, filled] = /\s-\w*t\s+["']?([\w.-]+?)(X{3,})?(?![\w.-])/.exec(p.text) ?? []
      const root = '^/(?:tmp|var/tmp|var/folders)/(?:.*/)?'
      const named = stem === undefined ? /\/tmp\.\w+$/ : new RegExp(`${root}${stem.replace(/\./g, '\\.')}${filled === undefined ? '\\.[A-Za-z0-9]{6,}' : '[\\w.]+'}$`)
      const isMade = (l: string) => (prefix === undefined ? named.test(l) : l.startsWith(bare(prefix)) && !l.slice(bare(prefix).length + 1).includes('/'))
      // The folder printed again with a slash is the same folder; a path under it is something put inside.
      const hits = new Set(lines.filter(l => /^\/\S+$/.test(l) && isMade(bare(l))).map(l => l.replace(/\/+$/, '')))
      for (const l of hits) if (![...hits].some(o => l.startsWith(`${o}/`))) found.push({ kind: 'dir', handle: l, part })
    }
  })

  if (isBackground) {
    const part = parts.findIndex(p => !SETUP.test(p.text))
    const p = parts[part]
    if (p !== undefined) job(p, part)
  }
  // The pid is what the command's own `echo $!` printed: sent to a file or labelled, `$!` prints no bare number.
  // `VAR=$(job & echo $!)` prints nothing itself: the pid shows only where VAR is echoed afterwards.
  const kept = /\b(\w+)=\$\([^)]*\becho\s+"?\$\{?!\}?"?\s*\)/.exec(command)?.[1]
  const held = kept ?? /\b(\w+)="?\$\{?!\}?"?/.exec(command)?.[1] ?? '!'
  // `echo $! > FILE; cat FILE` prints the pid too: the cat stands for the echo.
  const written = new RegExp(`^echo\\s+"?\\$\\{?(?:!|${held})\\}?"?\\s*>>?\\s*(\\S+?)[)}]*$`)
  const file = parts.map(p => words(written.exec(p.text)?.[1] ?? '')[0]).find(f => f !== undefined)
  const said = new RegExp(`^echo\\s+"?\\$\\{?(?:${kept === undefined ? '!|' : ''}${held})\\}?"?\\)?$`)
  const echo = parts.findIndex(p => said.test(p.text) || (file !== undefined && words(p.text.replace(/[)}]+$/, '')).join(' ') === `cat ${file}`))
  const numbers = lines.filter(l => /^\d+$/.test(l))
  // It is printed first when nothing before the echo prints; past that, only a number that stands alone can be told.
  // A list that ends in `&` runs in the background whole: what `build && serve &` prints comes after the echo.
  const isJob = (at: number) => parts.slice(at).find(p => !['&&', '||', '|'].includes(p.after))?.after === '&'
  // The folder mktemp made is echoed as its path.
  const temp = /\b(\w+)=["']?\$\(mktemp\b/.exec(command)?.[1]
  const isPath = (text: string) => temp !== undefined && new RegExp(`^echo\\s+[^$\`\\\\\\n]*\\$\\{?${temp}\\}?[^$\`\\\\\\n]*$`).test(text)
  const isFirst = parts.slice(0, Math.max(echo, 0)).every((p, at) => {
    const text = p.text.replace(BLOCK, '')
    return isJob(at) || p.after === '|' || SETUP.test(text) || QUIET.test(mask(text)) || WORDS.test(text) || isPath(text)
  })
  const pid = echo >= 0 && (isFirst || new Set(numbers).size === 1) ? numbers[0] : undefined
  const [only] = jobs
  // zsh prints 0 for `$!` when the job was started inside a subshell that has closed.
  // Captured by `$(`, piped into anything but a tee that prints, standing before the job or behind a label with no line break, the echo puts no pid on a line of its own.
  const isOn = parts[echo]?.after !== '|' || /^tee\s(?!.*>)/.test(parts[echo + 1]?.text ?? '')
  const isShown = echo > (only?.part ?? -1) && isOn && (kept !== undefined || !/\$\([^)]*\becho\s+"?\$\{?!/.test(command)) && !parts.slice(0, echo).some(p => GLUES.test(p.text))
  if (only !== undefined && jobs.length === 1 && pid !== undefined && pid !== '0' && isShown) only.pid = pid
  return [...jobs, ...found]
}

// A column that holds several words: with one before PID, the pid's cell cannot be told by counting.
const WORDY = /^(?:STARTED|LSTART|COMMAND|CMD|ARGS|COMM|UCOMM)$/

// Column names and nothing else: an echo that says PID, or a row whose command holds the word, is no header.
const isHeader = (l: string) => /(?:^|\s)PID(?:\s|$)/.test(l) && l.split(/\s+/).every(c => /^[A-Z%]+$/.test(c))

// A failed kill, an echo or a PPID column names the pid too: its row opens with it, or holds it under PID.
const isRowed = (lines: readonly string[], pid: string) => {
  let at = -1
  let isLoose = false
  return lines.some(l => {
    const cells = l.split(/\s+/)
    if (isHeader(l)) {
      at = cells.indexOf('PID')
      isLoose = cells.slice(0, at).some(c => WORDY.test(c))
      return false
    }
    return cells[0] === pid || (at >= 0 && (isLoose ? cells.includes(pid) : cells[at] === pid))
  })
}

const receipts = (parts: readonly Part[], lines: readonly string[], list: readonly (Thing & { part?: number })[]): Receipt[] => {
  const has = (re: RegExp) => lines.some(l => re.test(l))
  const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0
  // How many blocks are open where each part starts: a check inside one may be skipped, never called, or have its output kept.
  let depth = 0
  let isWhole = true
  const inside = parts.map(p => {
    const m = mask(p.text)
    const was = depth
    depth += Number(OPENS.test(m)) + count(m, /(?:^|[\s)])\{(?=\s|$)/g) + count(m, /\(/g)
    depth -= Number(/^(?:fi|done|esac)(?![\w-])/.test(m)) + count(m, /(?:^|\s)\}(?=[\s;)]|$)/g) + count(m, /\)/g)
    isWhole &&= depth >= 0
    return was
  })
  isWhole &&= depth === 0

  return parts.flatMap((p, part): Receipt[] => {
    const text = p.text.replace(/\s2>\s*(?:&1|\/dev\/null)/g, '')
    if (/[<>]/.test(mask(text)) || p.after === '|' || p.after === '|&') return []
    const w = words(text)
    const flags = w.slice(1).filter(x => x.startsWith('-'))
    const args = w.slice(1).filter(x => !x.startsWith('-'))
    // A check that prints nothing either way proves absence only where it must have run.
    const isPastExit = parts.slice(0, part).some(q => /^(?:(?:then|else|do|[{(!])\s*)*(?:exit|return)(?![\w-])/.test(q.text))
    // Text printed with no line break glues itself to the check's first line, and a pid or a header is read at a line's start.
    const isGlued = parts.slice(0, part).some(q => GLUES.test(q.text))
    const isSure = isWhole && inside[part] === 0 && !isPastExit && !isGlued && ['', ';', '\n', '&'].includes(p.before)
    // 126 and up: a tool was not found or the shell was killed. With errors hidden, the code is all that says so.
    const isLost = lines.some(l => /^Exit code (?:12[6-9]|1[3-9]\d|2\d\d)$/.test(l) || (/^\(eval\):\d+: /.test(l) && !GOES_ON.test(l)))

    // The call's status is its last command's: where the call did not fail, a check that ends it found what it looked for.
    const isFound = part === parts.length - 1 && p.after === '' && !has(/^Exit code \d+$/)

    if (w[0] === 'pgrep') {
      const [pattern] = args
      const isRead = args.length === 1 && flags.every(f => /^-[flai]+$/.test(f)) && flags.some(f => f.includes('f'))
      if (pattern === undefined || !isRead || !isSure || isLost || has(/pgrep:|command not found: pgrep/)) return []
      let re: RegExp
      try {
        re = new RegExp(pattern, flags.some(f => f.includes('i')) ? 'i' : '')
      } catch {
        return []
      }
      const isMatch = (x: Thing) => x.kind === 'process' && re.test(x.handle)
      const alive = lines.flatMap(l => /^(\d+)(?:\s|$)/.exec(l)?.[1] ?? [])
      if (isFound && alive.length === 0) return []
      // pgrep prints every match: when each is a pid already listed, an entry of that text with no pid has no process left.
      const isKnown = alive.every(pid => list.some(x => isMatch(x) && x.pid === pid))
      // A pgrep that sees the job this command started prints its pid a second time: once is the echo alone, and its silence says nothing.
      const isBlind = list.some(x => x.part !== undefined && x.part < part && isMatch(x) && x.pid !== undefined && alive.filter(pid => pid === x.pid).length < 2)
      // A line that ends in a digit and opens with none may hold a pid glued to other output: then not every match is known.
      const isHidden = alive.length > 0 && lines.some(l => /^\D.*\d$/.test(l) && !/^Exit code \d+$/.test(l))
      return isKnown && !isBlind && !isHidden ? [{ part, clears: x => isMatch(x) && (alive.length === 0 || x.pid === undefined) }] : []
    }
    if (w[0] === 'ps') {
      const pids = w.flatMap((x, i) => (w[i - 1] === '-p' ? x.split(/[,\s]+/) : []))
      // With no pid column there is no row to find: that ps cannot show its pid gone.
      const columns = w.flatMap((x, i) => (w[i - 1] === '-o' ? x.split(',') : /^-o./.test(x) ? x.slice(2).split(',') : []))
      if (columns.length > 0 && !columns.some(c => /^pid(?:=|$)/i.test(c))) return []
      if (pids.length === 0 || !pids.every(x => /^\d+$/.test(x)) || !lines.some(isHeader)) return []
      // A ps that may have been skipped answers only when every ps of the command printed its header.
      // Only a ps with no format of its own prints `PID TTY TIME CMD`: such a ps is counted against that header alone.
      const isBare = (q: Part) => /^ps(?:\s|$)/.test(q.text) && !/\s-\w*[fjlov]|\s[a-zA-Z]*u[a-zA-Z]*(?:\s|$)/.test(q.text)
      const [isAsked, isPrinted] = isBare(p) ? [isBare, (l: string) => /^PID\s+TTY\s+TIME\s+CMD$/.test(l)] : [(q: Part) => /^ps(?:\s|$)/.test(q.text), isHeader]
      if (!isSure && lines.filter(isPrinted).length < parts.filter(isAsked).length) return []
      const gone = pids.filter(x => !isRowed(lines, x))
      if (gone.length === 0) return []
      return [{ part, clears: x => x.pid !== undefined && gone.includes(x.pid) }]
    }
    if (w[0] === 'lsof') {
      const port = w.map(x => /^(?:-[nPt]*i)?(?:tcp)?:(\d+)$/i.exec(x)?.[1]).find(x => x !== undefined)
      const isRead = w.slice(1).every(x => LSOF.test(x)) && flags.some(f => /^-[nPt]*i/.test(f))
      if (port === undefined || !isRead || !isSure || isLost || isFound || has(/COMMAND\s+PID\s+USER|^COMMAND\b|^\d+$|lsof:|command not found: lsof/)) return []
      return [{ part, clears: x => x.port === port }]
    }
    if (w[0] === 'tmux' && parts.some(q => ELSEWHERE.test(mask(q.text)))) return []
    if (w[0] === 'tmux' && (w[1] === 'has-session' || w[1] === 'has') && w[2] === '-t') {
      const name = w[3]?.replace(/^=|:$/g, '')
      if (isFound || (!has(NO_SERVER) && !lines.includes(`can't find session: ${name}`))) return []
      return [{ part, clears: x => x.kind === 'tmux' && x.handle === name }]
    }
    if (w[0] === 'tmux' && w.length === 2 && (w[1] === 'ls' || w[1] === 'list-sessions')) {
      if (!has(/^[^\s:]+: \d+ windows/) && !has(NO_SERVER)) return []
      // Text printed with no line break stands before the first session's line: the name is looked for behind it too.
      const isListed = (name: string) =>
        lines.some(l => l.startsWith(`${name}:`) || new RegExp(`[^\\w.-]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: \\d+ windows`).test(l))
      return [{ part, clears: x => x.kind === 'tmux' && !isListed(x.handle) }]
    }
    if (w[0] === 'ls' || w[0] === 'stat') {
      const shown = lines.flatMap(l => NO_FILE.exec(l)?.[1] ?? []).map(bare)
      const missing = args.map(bare).filter(a => shown.includes(a))
      return [{ part, clears: x => x.kind === 'dir' && missing.some(a => `${bare(x.handle)}/`.startsWith(`${a}/`)) }]
    }
    return []
  })
}

const check = (item: Entry) => {
  const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  if (item.kind === 'tmux') return `tmux has-session -t ${quote(item.handle)}`
  if (item.kind === 'dir') return `ls -d ${quote(item.handle)}`
  if (item.pid !== undefined) return `ps -p ${item.pid}`
  if (item.port !== undefined) return `lsof -i :${item.port}`
  return `pgrep -f ${quote(item.handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))}`
}

const load = async ($: EngineInterface): Promise<Entry[]> => {
  const stored = await $.store.get(KEY)
  return Array.isArray(stored) ? (stored as Entry[]) : []
}

// Tool calls of one turn run side by side, and each rewrites the whole list.
let queue: Promise<unknown> = Promise.resolve()

const change = ($: EngineInterface, fn: (list: Entry[]) => Entry[]) => {
  const work = async () => {
    await $.store.set(KEY, fn(await load($)))
    // A Dismiss all armed against one list must not fire on another.
    await update($, armed, () => false)
    await update($, tick, n => n + 1)
  }
  queue = queue.then(work, work)
  return queue
}

// The mod's one look of its own: a path that is not there needs no command's word for it.
const sweep = async ($: EngineInterface) => {
  const dirs = (await load($)).filter(o => o.kind === 'dir')
  const here = await Promise.all(dirs.map(o => $.fs.exists(o.handle)))
  const gone = new Set(dirs.filter((_, i) => !here[i]).map(o => o.id))
  if (gone.size > 0) await change($, list => list.filter(o => !gone.has(o.id)))
}

// Opening an open pane only retitles it: one behind another tab comes forward by being reopened.
const show = async ($: EngineInterface) => {
  const pane = (await $.ui.panes()).find(p => p.id === PANE)
  if (pane?.isShown === false) await $.ui.close({ id: PANE })
  await $.ui.open({ id: PANE, title: TITLE })
}

export const register: Register = (on, options) => {
  const row = (options.row as string).trim() || 'teardown-ledger'

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'teardown', description: 'Open the teardown ledger pane' })
    await sweep($)
    return next(e)
  })

  on('command.run', { command: 'teardown' }, async $ => {
    await show($)
    return { text: 'Teardown ledger opened.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    // An errored call that never reached the shell, or that the shell could not parse, ran nothing: its silence is no receipt.
    if (ran.isError && (!/^Exit code \d+/m.test(ran.text ?? '') || /^\(eval\):\d+: (?:parse error near|unmatched )/m.test(ran.text ?? ''))) return ran

    const out = ran.isError ? (ran.text ?? '') : `${ran.result.stdout}\n${ran.result.stderr}`
    const lines = out.split('\n').map(l => l.trim())
    const parts = split(e.command)
    const isBackground = e.run_in_background === true || (!ran.isError && ran.result.backgroundTaskId !== undefined)
    const drafts = spawned(e.command, parts, isBackground, lines)
    // A background task hands back no output yet: its silence is not a check's.
    const found = isBackground ? [] : receipts(parts, lines, [...(await load($)), ...drafts])
    if (drafts.length > 0 || found.length > 0) {
      const at = await $.clock.now()
      const cwd = await $.session.cwd()
      // One text under two pids is two processes: folded into one, the old pid shown gone settles the live one.
      const isSame = (a: Thing, b: Thing) => a.kind === b.kind && a.handle === b.handle && a.pid === b.pid
      await change($, list => {
        // An entry this command's check settled is no twin of what the command then started.
        const kept = list.filter(o => !found.some(r => r.clears(o)))
        // A check clears what the same command made only when it comes after it: a twin started past the check lives.
        // A message the same tool could have printed before the thing was made is not about it.
        const tool = (p: Part | undefined) => words(p?.text ?? '')[0]?.replace(/^stat$/, 'ls')
        // It printed none with its errors sent away, or as a tmux that only starts a session; and silence is no message at all.
        const isMute = (q: Part) => /\s(?:2|&)>\s*\/dev\/null|>\s*\/dev\/null\s+2>&1/.test(q.text) || /^tmux\s+new(?:-session)?(?:\s|$)/.test(q.text)
        const isOld = (r: Receipt, d: Draft) =>
          !['pgrep', 'lsof'].includes(tool(parts[r.part]) ?? '') && parts.slice(0, d.part).some(q => tool(q) === tool(parts[r.part]) && !isMute(q))
        const made = drafts.filter(d => !found.some(r => r.part > d.part && r.clears(d) && !isOld(r, d)))
        return [
          ...kept,
          ...made
            .filter((d, i) => !kept.some(o => isSame(o, d)) && made.findIndex(o => isSame(o, d)) === i)
            // Calls run side by side read one clock: numbered from 0 each, their entries share an id, and a Dismiss or a sweep of one takes the other.
            .map(({ part, ...d }, i) => ({ ...d, id: `${at}-${list.length + i}`, at, cwd, ...(e.agentId !== undefined && { isAgent: true as const }) })),
        ]
      })
    }
    await sweep($)
    return ran
  })

  // The engine asks for one row per mod: naming another mod's row is the only way onto it.
  on('ui.render', { component: 'AbovePrompt', plugin: row }, async ($, e, next) => {
    const below = await next(e)
    await read($, tick)
    const list = await load($)
    if (e.props.hasSurvey || list.length === 0) return below

    const { Box, Button } = $.ui.resolve(e)
    const count = (
      <Button
        key="teardown"
        plain
        label={`🧹 Teardown ${list.length}`}
        onPress={() => {
          void show($)
        }}
      />
    )
    // Beside core's own drawing in a row, the desktop app draws a button at the band's right edge.
    if (below.type === 'engine')
      return (
        <Box flexDirection="column">
          {below}
          <Box>{count}</Box>
        </Box>
      )
    return (
      <Box flexDirection="row" gap={2}>
        {below}
        {count}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    await read($, tick)
    const list = await load($)
    const now = await $.clock.now()
    const isArmed = await read($, armed)

    return (
      <Box flexDirection="column" gap={1}>
        {list.length === 0 && <Text dimColor>Nothing unsettled.</Text>}
        {list.map(item => {
          const days = Math.floor((now - item.at) / DAY)
          const settle = check(item)
          const from = [KIND[item.kind], item.cwd, item.isAgent && 'subagent', days >= 1 && `${days}d ago`]
          return (
            <Box flexDirection="column">
              <Text>{item.handle}</Text>
              <Text dimColor>{from.filter(Boolean).join(' · ')}</Text>
              <Text dimColor>{settle}</Text>
              <Box flexDirection="row" gap={1}>
                <Button
                  key={`copy-${item.id}`}
                  label="Copy check"
                  onPress={press => {
                    void $.ui.copy({ text: settle, surface: press.surface })
                  }}
                />
                <Button
                  key={`dismiss-${item.id}`}
                  label="Dismiss"
                  onPress={() => {
                    void change($, l => l.filter(o => o.id !== item.id))
                  }}
                />
              </Box>
            </Box>
          )
        })}
        {list.length > 0 && (
          <Box flexDirection="row" gap={1}>
            <Button
              key="clear"
              label={isArmed ? `Dismiss all ${list.length}?` : 'Dismiss all'}
              onPress={() => {
                void (isArmed ? change($, () => []) : update($, armed, () => true))
              }}
            />
            {isArmed && (
              <Button
                key="keep"
                label="Keep"
                onPress={() => {
                  void update($, armed, () => false)
                }}
              />
            )}
          </Box>
        )}
      </Box>
    )
  })
}
