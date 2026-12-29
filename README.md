# Clean Sessions

Pick old Claude Code sessions from a list with checkboxes and move them to a trash you can restore from.

Claude Code keeps every conversation so that `/resume` can reopen it. The list grows fast, and `/resume` has no way to delete from it. This plugin adds `/clean-sessions`, a panel where you select the sessions you no longer need.

![The session list, with three sessions selected and ready to move to the trash](docs/select.png)

See every project at once, largest sessions first:

![All projects, sorted by size, with a bar that compares the sizes](docs/all-projects.png)

Changed your mind? Restore sessions from the trash, or delete them forever:

![The trash, with buttons to restore or delete forever](docs/trash.png)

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
- **Never follows links.** Symbolic links in a session's folder stay where they are while it is in the trash, so restoring finds them in place, and are removed when you delete it forever. What they point to is not touched.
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
/plugin install clean-sessions --marketplace vinicius-oa/claude-code-clean-sessions
```

From a shell:

```
claude plugin install clean-sessions --marketplace vinicius-oa/claude-code-clean-sessions
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `vinicius-oa/claude-code-clean-sessions`, then Add plugin.

## Privacy policy

Clean Sessions collects no data. It has no server, no analytics and no accounts, and it makes no network requests. The author never receives anything from your computer.

- **What it uses:** the session files listed under [What it reads](#what-it-reads), on your computer, only to show the list and do what you select.
- **What it keeps:** the sessions you move to the trash and their `manifest.json` files, in `clean-sessions-trash` in your Claude Code folder.
- **For how long:** until you restore them or delete them forever. Uninstalling the plugin does not empty the trash.

If this ever changes, this section and the changelog will say so before the new version is released.

## Support

Report a bug or ask a question in [GitHub issues](https://github.com/vinicius-oa/claude-code-clean-sessions/issues). Issues are public, so do not paste session contents or anything private. To report a security problem, open an issue that asks for a private contact, without the details.

## Develop

```
claude --plugin-dir .            # run it from this folder
claude plugin test .             # run the tests
claude plugin validate --strict .
```

## License

MIT
