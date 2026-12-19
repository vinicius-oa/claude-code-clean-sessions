# Clean Sessions

Pick old Claude Code sessions from a list with checkboxes and move them to a trash you can restore from.

Claude Code keeps every conversation so that `/resume` can reopen it. The list grows fast, and `/resume` has no way to delete from it. This plugin adds `/clean-sessions`, a panel where you select the sessions you no longer need.

```
 This project                          4 sessions · 9.9 MB

 • Plan the release     this session    1.1 MB   Dec 19
 ■ Fix the cart total                   8.6 MB   Dec 17
 □ Add checkout tests                   293 KB   Dec 14
 ■ (empty)                                33 B   Dec 13

 2 selected · 8.6 MB
 [D] Move to trash
 C Clear  A Select all  E Select empty  S By size
 G All projects  T Trash
 ↑↓ move · Enter select · Esc close
```

## Use it

Type `/clean-sessions`, then:

| Key | What it does |
| --- | --- |
| `↑` `↓` or `Tab` | Move between rows |
| `Enter` | Select or unselect the row |
| `a` / `e` / `c` | Select all / select empty sessions / clear the selection |
| `d` | Move the selected sessions to the trash |
| `s` / `g` | Sort by size or date / show all projects or this one |
| `n` / `p` | Next or previous page |
| `t` | Open the trash, where `r` restores and `x` deletes forever |
| `Esc` | Close |

In the desktop app and VS Code, click the rows and buttons instead.

## What it does to your files

- **Moves, not deletes.** A session goes to `clean-sessions-trash` in your Claude Code folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), with its subagent files, saved tool results and file edit history. Restoring puts every file back where it was.
- **Frees disk space only when you delete forever.** That happens in the trash view and asks first. It cannot be undone. The trash is never emptied by itself.
- **Leaves open sessions alone.** The session you are in, and any other that is open on this computer, cannot be selected. This is checked again at the moment of the move.
- **Never touches** project memory, settings or your code.
- **Stays on your computer.** It makes no network requests and runs no other programs.

Good to know:

- Prompts you typed also stay in Claude Code's own `history.jsonl`, which this plugin does not change. Do not count on it to erase something secret.
- Claude Code deletes transcripts older than 30 days by default (`cleanupPeriodDays`). Sessions in the trash are safe from that, but one you restore is subject to it again.

## What it reads

- **Transcripts, only to build the list.** It reads the first and last 64 KB of each session file to find its title, its project folder and whether it is empty. That can include the first or last prompt, which stands in as the title when a session has none.
- **Which sessions are open**, from Claude Code's `sessions` folder, so that it can lock them.
- **File names, sizes and dates** of what belongs to each session.

Nothing it reads is sent anywhere or given to Claude. Each session in the trash has a `manifest.json` with its title, project name, size, date and file list, which is how it is restored. That file goes when you restore the session or delete it forever.

## Install

Needs Claude Code 2.1.323 or later.

At the prompt of a terminal session:

```
/plugin install clean-sessions --marketplace vinicius-oa/clean-sessions
```

From a shell:

```
claude plugin install clean-sessions --marketplace vinicius-oa/clean-sessions
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `vinicius-oa/clean-sessions`, then Add plugin.

## Develop

```
claude --plugin-dir .            # run it from this folder
claude plugin test .             # run the tests
claude plugin validate --strict .
```

## License

MIT
