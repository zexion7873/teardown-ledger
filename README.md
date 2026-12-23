<div align="center">

# 🧹 teardown-ledger

[![CI: check](https://github.com/zexion7873/teardown-ledger/actions/workflows/check.yml/badge.svg)](https://github.com/zexion7873/teardown-ledger/actions/workflows/check.yml)

<img src="docs/hero.svg" width="760" title="Drawn by hand from sample entries, not a screenshot." alt="A drawing of the mod, not a screenshot. On the left, a session has run three Bash commands: a dev server put in the background on port 5173, a tmux session named probe, and a temp folder made at /tmp/qa-run. Its reply says The page renders. Done. Under it, above the prompt box, a button reads Teardown 3. On the right, a pane titled Teardown ledger lists the same three things: each shows what it is and where it was made, the check that would settle it (lsof on the port, tmux has-session, ls on the folder), a Copy check button and a Dismiss button; the folder is marked 2d ago, and a Dismiss all button sits under the list.">

**Keeps the processes, ports and temp folders a Claude Code session spawned
until their absence is shown: a count above the prompt and a pane.**

[![License: MIT](https://img.shields.io/github/license/zexion7873/teardown-ledger?style=flat)](LICENSE)
[![Surface: desktop | terminal](https://img.shields.io/badge/surface-desktop%20%7C%20terminal-lightgrey?style=flat)](#what-it-reads-and-writes)
[![Network: none](https://img.shields.io/badge/network-none-brightgreen?style=flat)](#what-it-reads-and-writes)

No model calls. No network requests. No running, blocking or rewriting a
command. One mod reading the Bash calls the session already made.

</div>

---

An agent that runs a dev server, opens a tmux session or makes a temp folder
during a check is supposed to tear it down afterwards, and to show that it is
gone rather than say that it killed it. teardown-ledger watches the Bash tool
calls of a session and its subagents, records what they leave behind, and
clears an entry only on absence it has seen, in a later command's own output
or, for a temp folder, by looking for the folder itself:

- a count above the prompt while something is unsettled
- a pane (`/teardown`) listing each unsettled thing, where it was made and the
  check that would settle it, with Dismiss per entry and a two-press Dismiss all

There is one ledger for the machine: every session shows every unsettled
entry, wherever it was made. A session catches up with another session's
changes the next time it redraws.

It never runs, blocks or rewrites a command, and it makes no model calls and no
network requests.

## What is recorded

| A command that | is kept as |
| --- | --- |
| puts a job in the background with `&`, unless it also `wait`s | a process, named by that job's text |
| runs as a background task | a process, named by its first part that is not `cd`, `export`, `source`, `set` or a bare `VAR=value` |
| runs `tmux new-session -s NAME` on the default server | a tmux session |
| runs `mkdir` on a literal path under `/tmp` or `/private/tmp` | a temp folder |
| runs `mktemp -d` and prints the path it made | a temp folder |

A process also keeps its pid when the command starts one job and echoes `$!`
on a line of its own: `echo $!`, or `PID=$!` and later `echo $PID`, in a
subshell too. `echo $! | tee FILE`, `echo $! > FILE; cat FILE` (with `>>`, or
`echo $PID > FILE`, as well) and `PID=$(job & echo $!); echo $PID` print it
the same way. The pid is the first bare number printed when nothing before
that echo prints one, so a status code printed after it is not mistaken for
it. Known to print none: a job put in the background and what `&&` or `||`
joins to it, `cd`, `sleep`, `kill`, `rm`, `cp`, `mv`, `chmod`, `unset`, `trap`,
a `[ ]` test, a loop's or an `if`'s own words, a variable filled from `$( )`,
`pwd`, `X --version`, a command whose output goes to a file, an `echo` that
opens with plain words, and the `echo` of a folder `mktemp` made. Behind
anything else (a build followed by `;`, `ls`, `lsof`, `git status`, an `echo`
of a variable) a number counts only if it is the one bare number there is, so
`wc -l < f` before the job does not pass its count off as the pid. No pid is
kept where the echo puts none on a line of its
own: sent to a file that is not printed back, captured by `$( )`, piped into
anything but a `tee`, placed before the job, printed inside a label, or
standing behind an `echo -n` or a `printf` with no closing line break. `0`,
which zsh prints for a job started in a subshell that has closed, is no pid. A
process keeps its port when the text names one (`--port N`, `PORT=N`,
`localhost:N`, `http.server N`).

The same job seen again is one entry, unless its pid differs: a server started
again under a new pid is a second entry, and each settles by its own check.
Run the same background command three times, echoing `$!` each time, and three
entries stand until something shows them gone, because the ledger cannot tell
a dead one from a live one by itself. One `ps -p A,B,C` settles every pid it
prints no row for. Started without `echo $!`, the same text is one entry
however often it runs.

A temp folder is listed once, however often its path is printed, and a path
printed under it is something put inside, not a folder made. After
`mktemp -d -t NAME` the folder is the printed path under a temp root that ends
in `NAME.` and six or more letters and digits; `NAME.log` is a file.

A session made on another tmux socket is not recorded: the check the ledger
offers asks the default server, which never had it. Another socket is `-L` or
`-S` before the tmux command, with other flags glued on or not (`-uL qa`), or
a `TMUX_TMPDIR=` anywhere in the command, an `export` on an earlier line
included. A session started on the default server beside one on another socket
is recorded.

The command is read much as the shell reads it. A comment is left out, so the
`&` in `# build & test` starts no job and a check named in one settles
nothing. Lines joined by a backslash are one command. A heredoc's body is not
read where its delimiter is a plain word, quoted or not (`<<EOF`, `<<'END-SH'`,
`<<\EOF`), inside a quoted `"$(cat <<'EOF' ... )"` and behind another string
on its line (`cd "$(git rev-parse --show-toplevel)" && python3 - <<'EOF'`) as
well: the `&` in
`python3 - <<'EOF'` is Python's, and a `tmux new-session` or a `pgrep` written
into a script has not run. Whatever a `sh <<EOF` body starts is missed for the
same reason. A command zsh could not parse (`parse error near`, `unmatched`)
ran nothing, and records and settles nothing; `parse error: condition
expected` is a `[` complaining as it runs, and the rest of that command counts.

## What settles an entry

A temp folder settles by itself once it is gone: at each Bash call and at each
session start the mod looks for every folder on the ledger and drops the ones
that are not there, whoever removed them. It looks; it runs nothing. Everything
else settles only by the output of a check:

| Entry | Check | Settles when |
| --- | --- | --- |
| process | `pgrep -f PATTERN` | it prints no pid and PATTERN matches the entry's text |
| process with no pid | `pgrep -f PATTERN` | every pid it prints already belongs to a listed entry PATTERN matches |
| process with a pid | `ps -p PID`, `ps -p PID,PID` | its header prints with no row for that pid; given several, each pid without a row |
| process with a port | `lsof -i :PORT`, `lsof -iTCP:PORT` | it prints nothing; a UDP-only check says nothing of a TCP server |
| tmux session | `tmux has-session -t NAME` | it prints `can't find session: NAME`, or that no server is running on the default socket |
| tmux session | `tmux ls` | it lists the sessions, or no server, without NAME |
| temp folder | `ls PATH`, `stat PATH` | it prints `No such file or directory` for the folder or one above it |

`kill`, `pkill`, `tmux kill-session` and `rm` settle nothing. `pgrep` and `lsof`
print nothing either way, so they count only where they must have run and kept
their output: not after `&&` or `||` (a line break after either changes
nothing), not after an `exit` or `return`, not piped, not redirected
(`2>/dev/null` and `2>&1` aside), not as a background task, and not inside a
block the shell may skip or whose output it may keep: an `if`, a loop, a
`case`, a `{` group, a function body, a `( )` or `$( )` group. A check that
stands outside every block of its command counts, before the block or after
it, a block opened inside another included. An `|| echo gone` after one is
fine; the check ran first. Two shapes settle nothing by silence, wherever the
check stands. A command that holds a `case` with patterns written `stop)`, not
`(stop)`: the pattern's `)` cannot be told from a group's. And a loop or an
`if` written on one line inside a function or a `$( )`
(`up() { for i in 1 2; do ...; done; }; up; lsof -i :3000`): its opening word
is not the first of its part and goes uncounted. The same function written
over several lines counts.

Neither counts on a call that may not have reached it: one that never reached
the shell, one zsh could not parse, one zsh stopped partway (`no matches
found`, `bad substitution`, `parameter not set`: any complaint of zsh's own
but that one command could not be found or run), one whose own tool was not
found, or one that ended with exit code 126 or more (a tool that could not
run, a shell that was killed).

Neither counts behind output that ends with no line break: the text lands on
the check's first line and hides a pid or a header behind it. Where the
command shows it (an `echo -n`, a `print -n`, a `printf` whose format does not
end in `\n`), every later check of that command is void. Where it does not (a
`curl` body, a file with no final line break), the exit status stands in: a
`pgrep`, `lsof` or `tmux has-session` that ends a call that did not fail found
what it looked for, and settles nothing. `lsof`'s header is looked for
anywhere on a line, and a `pgrep` that printed pids settles nothing while
another line ends in a number glued to text.

A `pgrep` in a command that started a job and echoed its pid counts only if it
saw that job: the pid must show a second time, in the `pgrep`'s own output.
Where it does not, the pattern does not match the process, and its silence
about anything else says nothing. With no pid echoed there is nothing to
compare: `python3 x.py & sleep 1; pgrep -f "python3 x.py"` prints nothing on
macOS while the job lives, and the job is not listed.

`ps` answers by its header, a line of column names that holds `PID`, so it
counts after `&&` as well; with the header switched off (`-o pid=`), or with
an `-o` list that has no `pid` column, it settles nothing. Where a command
holds more `ps` than headers, one of them was skipped, and only a `ps` that
must have run counts; a plain `ps -p` is counted against the plain header
(`PID TTY TIME CMD`) alone, so a `ps aux | grep` beside it does not get in its
way. A pid's row is a line that opens with the pid, or holds it under the
header's `PID` column. The pid named inside another line, by a failed `kill`,
is no row; a line that opens with it, such as an `echo` of the pid alone,
reads as one, and the entry stays.

A tmux message is taken only for what it names. No server counts when the line
names the default socket (`no server running on .../default`, or `error
connecting to .../default (No such file or directory)`); another socket's
absence, or a socket the caller may not open, says nothing. A command that
also talks to another socket settles no session: whose server answered cannot
be told from the output. And a message the same tool could have printed before
a thing was made does not drop it: after `tmux kill-session -t web; tmux
new-session -d -s web; tmux has-session -t web`, the `can't find session` is
the kill's, and `web` is listed. An earlier one whose errors go to `/dev/null`
printed nothing, and does not stand in the way. `tmux ls` finds a session's
line behind text glued in front of it as well.

## Install

Requirements are below. At the prompt of a terminal session:

```
/plugin install teardown-ledger --marketplace zexion7873/teardown-ledger
```

From a shell:

```bash
claude plugin install teardown-ledger --marketplace zexion7873/teardown-ledger
```

In the desktop app, where `/plugin` does not run: click + next to the prompt
box, then Plugins, Add marketplace with `zexion7873/teardown-ledger`, then Add
plugin.

## Options

- `row`: the name of another mod whose row above the prompt the count joins,
  so the two take one row. Empty, the default, gives the count a row of its
  own. While that mod is not loaded, the count is not drawn. From a shell it
  can be set at install: `--config row=<that mod's name>`.

  The count is drawn inside that mod's row. It sits beside that mod's own
  content when teardown-ledger is the outer of the two hooks, or when that mod
  lays out what it is handed in a row; a mod that stacks it shows the count on
  the line above its own.

## What it reads and writes

| Hook | Reads | Changes |
| --- | --- | --- |
| `session.start` | whether each temp folder on the ledger still exists | registers `/teardown`; removes the folders that are gone |
| `command.run` (`/teardown`) | whether the mod's pane is open and shown | opens the pane; one open behind another pane's tab is closed and opened again, which brings it forward |
| `tool.call` (`Bash`) | the command and, once it has run, its output; the session's working directory; whether each temp folder on the ledger still exists | adds what the command left behind to the ledger and removes what its checks showed gone and the folders that are gone; the call and its result pass through as they were |
| `ui.render` (`AbovePrompt`, `Pane`) | the ledger, at each draw | draws the count and the pane; the count opens the pane as `/teardown` does; **Dismiss** deletes an entry, **Dismiss all** deletes every entry after a second press, **Copy check** puts an entry's check on the clipboard |

The ledger lives in Claude Code's per-plugin store on your machine, one list
for every session. An entry holds the text it was recognised by, a pid or port
when the command showed one, the working directory and the time. For a
background job that text is its command with leading `VAR=value` assignments,
a leading `then`, `do` or `else`, and redirections removed, so a secret passed
as an argument is kept there until the entry settles or is dismissed.

## Limits

It is a reminder, not a guarantee. Commands are matched by their text, and the
matching leans towards missing a spawn over recording one that never happened,
so an empty ledger does not prove a clean machine.

- Not recorded: a server started inside a tmux pane with `send-keys`, the
  app's own preview server, a daemon that forks by itself, a command typed into
  a terminal by hand, a `mktemp -d` whose path is never printed.
- A temp folder removed outside a session (by hand, by a reboot's cleanup)
  leaves the count at the next Bash call or session start, not at once. One
  folder printed under both of macOS's spellings (`/tmp/x` by `mktemp`,
  `/private/tmp/x` by `pwd -P` or git) is two entries until it is removed.
- A background command that ends by itself stays until a check or a Dismiss
  clears it. A background task reported as completed is not a receipt: the
  shell of `server & echo $!` completes while the server lives.
- The check offered for a process with no pid is `pgrep -f` of its text as
  typed. A process whose command line differs from that text prints nothing
  while it lives, and run by itself that silence settles the entry:
  `python3 x.py` on macOS (it runs as `Python x.py`), `npm run x -- --flag`
  (npm drops the `--`), a `$VAR` or a quoted argument, `npx x`, `env A=1 x`.
  Echo `$!` when starting such a job: an entry with a pid is checked with
  `ps -p`.
- A background task is named by its first part, so `pkill -f old; npm run dev`
  run as one is listed under the `pkill`. A `{ ...; }` group put in the
  background, and a `( )` group whose closing bracket stands on a line of its
  own, is listed under an empty name, a loop under `done`. Started with
  `echo $!` such an entry has a pid and `ps -p` settles it; with none, only
  Dismiss clears it. `(cd app && npm run dev) > log 2>&1 &` on one line is
  listed as `npm run dev`.
- A dead process can stay listed where the output is ambiguous: a `ps` with
  no header, a pid echoed on a line of its own beside the `ps`, a check inside
  a block, behind a label, or in a command with a `case`. The next plain
  check, or Dismiss, clears it.
- Exercised on macOS only. A `pgrep` that counts the shell wrapping it never
  prints nothing; `ps -p` and `lsof` settle the entry there.

## Requirements

A Claude Code build with function-hook plugins; CI validates and tests against
2.1.325.

## License

MIT
