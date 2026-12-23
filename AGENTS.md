# Working on teardown-ledger

A Claude Code mod: a plugin of function hooks, one module
(`plugin/hooks/register.tsx`). No package manager, no dependencies. `README.md`
says what the mod is for; this file covers what will waste your time.

Public at `zexion7873/teardown-ledger`. That repository is the marketplace an
install fetches.

## `plugin/` is what ships

The repo root is the marketplace; `plugin/` is the plugin
(`source: "./plugin"`). Docs and CI live outside it so they stay out of an
install.

The version line in `plugin/.claude-plugin/plugin.json` landing on `main` is
the publish; a tag or a GitHub release publishes nothing.

## What the mod must keep doing

Pinned by `plugin/tests/ledger.test.tsx`.

- **With nothing unsettled, the band is only what is beneath.** A band hook
  awaits `next(e)` and returns it; dropping it erases every other mod's band.
- **Only absence the mod has seen settles an entry**: a check's own output, or,
  for a temp folder, `$.fs.exists` answering that it is not there. Never the
  `kill` or `rm`, and never silence from a check that may not have run.
  Settling something still alive is the one error the mod exists to prevent; an
  entry that sticks has Dismiss.
- **A temp folder is looked for at each Bash call and each session start.** The
  owner chose this over receipts only, under which a folder removed without an
  `ls` stayed on the count for days. A process gets no such look: the engine
  has no read for one, and a pattern match would be the mod running the check.
- **Recording leans towards missing a spawn.** A false entry teaches the reader
  to ignore the count. The owner chose this over matching anything that
  mentions a port or a temp path. A heredoc's body is masked before the command
  is split for that reason: its `&` is its program's, and without the mask
  `set(a) & set(b)` in a Python heredoc is recorded as a job. Its lines are
  then left out of what is read: without that a `tmux new-session` written
  into a script is recorded, and a `pgrep` written into one settles an entry.
  Bodies are masked before quotes are: a quote in a body pairs with nothing,
  and without that order the string of `-m "$(cat <<'EOF'` closes inside its
  own body and the body's `&` starts a job. Whether a `<<` is quoted text is
  read from every string and comment before it, not from its own line: read
  from the line, the closing quote of `cd "$(git rev-parse --show-toplevel)"
  && python3 - <<'EOF'` passes for an opening one and the body is read as
  shell.
- **A process is its text and its pid.** A job started again under another pid
  is a second entry: folded into the first, the old pid shown gone settled the
  live one. Dead ones add up until checked, so one `ps` settles every pid it
  was asked about and prints no row for, and a `pgrep` that prints only listed
  pids settles the entry of that text that has none: without that, an entry
  with no pid could not be settled while a twin with one lived. One entry
  holding all its pids lost, for now: it changes the stored entry and the check
  the pane shows. The text is the command line `pgrep -f` will be asked for:
  the job's own redirections go, a `<` inside `$( )` or a string stays. Cut
  there too, `until [ "$(wc -l < f)" -ge 3 ]` is listed under a name no
  process has, and the check the pane offers settles the running loop.
- **The pid is what the command's own `echo $!` printed.** Counting printed
  numbers took a status code for it, and `ps -p 200` settles a live server.
  It is the first number only when nothing before the echo can print one:
  `QUIET` and `WORDS` list what cannot, and anything else can, because a
  program unknown to them (`make build;`) may print a count first as
  `wc -l < f` does. A list too short costs more than it looks: `cp
  .env.example .env` before the start loses the pid, the entry is offered a
  `pgrep` of the typed text, and that settles a live `python3 x.py`. The pid
  is taken only where that echo puts it on a line of its own. Captured,
  piped on, placed before the job or glued to a label, the bare number printed
  is another command's: without that, `printf 'pid: '; job & echo $!; curl -w
  '%{http_code}\n'` gives the entry pid 200.
- **A silent check counts by where it stands in its command.** Inside a block
  the shell may skip it or keep its output; outside every block it ran.
  Voiding every silent check of a command that holds a block anywhere lost: a
  dead process behind a script-shaped command could not be settled by it. A
  `case` is the exception: its pattern's `)` unbalances the count, and such a
  command settles nothing by silence. Telling that `)` from a group's needs a
  case parser, which lost to keeping the entry until the next plain check. A
  loop or an `if` opened past the first word of its part, as in the one-line
  `up() { for ...; done; }`, goes uncounted the same way and voids the same.
- **A silent check counts only on a call that reached it and kept its line.**
  A complaint of zsh's own, other than that one command could not be found or
  run, ended the call at that word; a check that ends a call that did not fail
  found something, whatever the output looks like, because output with no
  final line break (a `curl` body) hides the answer on its own line. Without
  either, a server that is listening is settled by the output that shows it.
- **A `pgrep` that did not see the job its own command started and echoed is
  blind.** The pid echoed must show again in the `pgrep`'s output; the text
  typed is not always the process's command line (`python3 x.py` runs as
  `Python x.py` on macOS). With no pid echoed there is nothing to compare, and
  a silent `pgrep` drops the job its command has just started.
- **A `ps` row is a line that opens with the pid, or holds it under a header
  of column names.** Taking any line that holds the pid lost: a failed `kill`
  names it, and the dead process stayed. Taking the `PID` column alone lost: an
  echo that says PID passed for a header, and a live process was settled.
- **The command is read as the shell reads it where that is cheap.** Comments
  are masked in one pass with the quotes (an apostrophe in a comment opens no
  quote), a backslash and its line break are a space, and a call zsh could not
  parse is left alone: each of those read as shell text has settled something
  alive or recorded a job that never started.
- **tmux sockets are kept apart by not looking across them.** A session made
  with `-L` or `-S`, or anywhere in a command that sets `TMUX_TMPDIR=`, is not
  recorded, and a command that talks to another socket gives no tmux receipt. No server counts only from a line that names the
  default socket and says it is not there. Tracking the socket per entry lost,
  for now: it changes the stored entry for a case the ledger can afford to
  miss.
- **One ledger for the machine**, under one store key, read at each draw. The
  owner chose this over a ledger per working directory (handoff-ledger's shape)
  and one per session: a process outlives its session and belongs to no repo.
  The pane's own `tick` read has no test: every write also sets `armed`, which
  the pane reads, and in the harness that write alone redraws it.
- **A subagent's commands are recorded**, marked as such.
- **An entry can be dismissed by hand**: one at a time, or all with a second
  press.
- **The mod only keeps the ledger.** It never runs, blocks or rewrites a
  command, the checks included, though the engine would let it. Looking for a
  temp folder is a read, not a command.

## What the engine does not tell a hook

- **A failed Bash call carries no `stdout` or `stderr`**, only `text`. That
  text has a line `Exit code N` when the shell ran; a call that was refused or
  blocked errors without it, and its silence must not read as an empty check.
  A command zsh cannot parse has the line, and `(eval):N: parse error near` or
  `unmatched`: nothing in it ran. `(eval):N: parse error: condition expected`
  is `[` at run time, and the rest ran. An exit code of 126 or more means a
  tool could not run or the shell was killed, so a check may not have been
  reached.
- **zsh ends the whole call on some complaints, with exit code 1.** `no matches
  found` from a builtin or a `for` list, `bad substitution`, `X: parameter not
  set`, `read-only variable`: nothing after that word ran, on that line or the
  next. `command not found`, `no such file or directory` and `permission
  denied` end only their own command. The `&` of a line that was cut short is
  still in the text, and is recorded as a job that never started.
- **The exit code is the last command's.** A call that did not fail ended on a
  command that succeeded: a `pgrep` or `lsof` there found something.
- **Nothing fires when a background task ends, and its end is not absence.**
  The shell of `server & echo $!` run as a background task completes with exit
  0 while the server lives.
- **Another process's write to the store does not redraw this one.** A read
  gets the fresh value; nothing prompts the read.
- **Tool calls of one turn run side by side.** Each rewrites the whole list, so
  writes go through one queue.
- **Opening a pane that is already open only retitles it.** One sitting behind
  another pane's tab stays there. `focus` on the open raises it, but only over
  an empty composer; closing it and opening it again raises it always, which
  is what the count and `/teardown` do.
- **Which of two mods on one band row is the outer hook is set by how they
  load**, not by either mod. On another mod's row the count arrives as that
  mod's `below` when it is the inner one, and is laid out as that mod lays
  `below` out.
- **Core's own drawing takes no cell on a terminal, so no terminal run shows
  what it does to a row.** `next(e)` answers `{ type: 'engine' }` when no mod
  beneath drew. In a row with a button, handoff-ledger 0.2.4 had its button at
  the right edge of the desktop app's band; that the engine element takes the
  row's width there is read from that mod's screenshots, not inspected. The
  count goes in a Box of its own under it, and in a row only beside another
  mod's content.
- **The test harness cannot put another mod above this one.** Its own hooks
  draw as a mod named `test`, always beneath, and a bare `key` in `find`
  addresses the mounted mod's elements only. What a shared row looks like with
  the other mod outside is seen in a real session.
- **A hook that throws is skipped, and a passing test does not say so.** The
  early return on a denied call has no test for that reason: without it the
  hook throws on the missing `result`, and the denial goes through just the
  same.

## Traps that cost time in the sibling mods

- **A new desktop session does not start where it ends up.** The app claims a
  pre-warmed session that started in a folder of its own, and no
  `session.start` follows the move. Read anything keyed by working directory
  when you draw, never at `session.start`.
- **A store file is named from the plugin id alone**
  (`<plugin>@<marketplace>`), so the same mod loaded from a checkout and from
  an install keeps two separate stores. A checkout loaded by `--plugin-dir`
  and one linked into a desktop session's mods folder are both `@inline` and
  share one.
- **An option is kept per plugin id too.** Settings hold it under
  `pluginConfigs`, keyed by the bare name for a checkout and by
  `<plugin>@<marketplace>` for an install, so a `row` set for one is unset for
  the other. `claude plugin configure <plugin>@<marketplace>` shows and sets
  the install's.
- **A terminal `claude` in an untrusted folder asks to trust it with "No, exit"
  preselected.** A tmux probe sends Down before Enter. This checkout is not
  trusted; trusting it is the owner's call, so a probe starts in a folder that
  already is and names `--plugin-dir` by absolute path.
- **A probe's `pkill -f X` kills every shell whose command line mentions X**,
  the one waiting on the probe included. Keep X out of the waiting command.
- **In a terminal, ctrl+x Tab walks the band's buttons only.** A pane's button
  takes a click: an SGR mouse press and release through `tmux send-keys -l`.
- **`tsc` fails on a fresh clone.** `plugin/tsconfig.json` extends
  `plugin/.claude-plugin/types/`, which the engine writes the first time the
  mod loads and git ignores.
- **`tsc` judges against wherever the mod last loaded.** Each load rewrites
  those types with the MCP tools connected then, and `$.tool.call` is typed
  over all of them: after a desktop session with many connectors a plain
  `$.tool.call(...)` in a test fails with TS2589. The tests call it through a
  narrow signature for that reason.

## The icon

`plugin/.claude-plugin/icon.png` is the listing icon for the plugin directory,
drawn by `tools/make-icon.mts` and rasterised by `rsvg-convert`. It is the one
image in the shipped tree, and nothing in the tree names it:
`claude plugin validate --strict plugin` finds it by path. The directory takes
the icon only from the first save or submission in the developer portal, so
regenerating it after that changes the file and not the listing. Nothing an
install from this repository's own marketplace draws is known to use it. It is
not checked in CI: the PNG depends on the machine's rasteriser.

## The hero and the social card

`docs/hero.svg` (the README's image) and `docs/social-card.png` (the repo's
social preview) are drawn by `tools/make-hero.mts` and
`tools/make-social-card.mts` from `tools/pane.mts`, a hand-drawn copy of the
pane: the mod's own tree needs the engine. Change a button label or what an
entry's rows show in `register.tsx` and both are stale; nothing checks either.
The card also renders `plugin.json`'s description and throws if it stops
reading `<tagline>: <accent>`. GitHub takes the social preview only through
Settings → General → Social preview, so a regenerated PNG is not live until
someone uploads it there. The README's `width=` must match the SVG's own
`width`. The PNG depends on the machine's rasteriser, so CI checks neither.

## Commands

```bash
claude plugin validate .                 # the marketplace manifest only
claude plugin validate --strict plugin   # the plugin and every engine call it makes
claude plugin test plugin                # plugin/**/*.test.tsx in the engine's harness
(cd plugin && tsc -p .)                  # only after the mod has loaded once
claude --plugin-dir plugin               # a session running this checkout
node tools/make-icon.mts | rsvg-convert -o plugin/.claude-plugin/icon.png # directory listing icon
node tools/make-hero.mts > docs/hero.svg                                  # README hero
node tools/make-social-card.mts | rsvg-convert -o docs/social-card.png    # social preview
```
