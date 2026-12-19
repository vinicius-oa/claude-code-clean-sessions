import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Screen, SessionRow, TrashRow } from '../types'
import {
  deleteEntries,
  readSessions,
  readTrash,
  restoreEntries,
  trashSessions,
  type Outcome,
} from './disk'
import { bar, clip, count, formatDate, formatSize, widthOf } from './format'

const NAME = 'clean-sessions'
const PANE = 'clean-sessions'

// Text with no color takes the terminal's own, which is white on a dark
// terminal whatever Claude Code's theme is: unreadable on a light theme's pane.
// So every text names its ink, over a paper of the theme's that it is made for.
const INK = 'text'
const PAPER = 'inverseText'
const ACCENT = 'permission'
const DANGER = 'error'
const QUIET = 'inactive'

const BAR = 8

const START: Screen = {
  mode: 'sessions',
  scope: 'project',
  sort: 'recent',
  first: 0,
  list: 0,
  sessions: [],
  trash: [],
  marked: [],
  notice: '',
  isBusy: false,
  isConfirming: false,
  isPlain: false,
}

const screen = atom({ plugin: 'clean-sessions', key: 'screen' } as const, START, {
  shape: 'screen-3',
})

/** The key of the element that has the keyboard, so that its row can be lit. */
const focus = atom({ plugin: 'clean-sessions', key: 'focus' } as const, '')

type Engine = EngineInterface
type Item = {
  key: string
  title: string
  project: string
  at: number
  size: number
  tag: string
  canMark: boolean
}

const sessionItem = (row: SessionRow): Item => ({
  key: row.id,
  title: row.title,
  project: row.project,
  at: row.usedAt,
  size: row.size,
  tag: row.lock === 'current' ? 'this session' : row.lock === 'open' ? 'open' : '',
  canMark: row.lock === undefined,
})

const trashItem = (row: TrashRow): Item => ({
  key: row.entry,
  title: row.title,
  project: row.project,
  at: row.trashedAt,
  size: row.size,
  tag: '',
  canMark: true,
})

/** What the list holds now, in the order drawn. */
const itemsOf = (now: Screen): Item[] => {
  if (now.mode === 'trash') return now.trash.map(trashItem)
  return now.sessions
    .filter(row => now.scope === 'all' || row.isHere)
    .sort((a, b) => (now.sort === 'size' ? b.size - a.size : b.usedAt - a.usedAt))
    .map(sessionItem)
}

async function set(
  $: Engine,
  change: Partial<Screen> | ((now: Screen) => Partial<Screen>),
): Promise<void> {
  await update($, screen, now => ({
    ...now,
    ...(typeof change === 'function' ? change(now) : change),
  }))
}

/**
 * The key a row is drawn under. Every new list gives its rows new ones: a focus
 * asked of a key that is drawn already lands where that row was, not where it will be.
 */
const rowKey = (now: Screen, key: string): string => `${key}@${now.list}`

/**
 * Moves the keyboard to an element, and the light with it. Claude Code keeps its
 * mark at a place, not on a row, so a list that changed must say where it goes;
 * and a move made here is not heard by the `ui.focus` hook below.
 */
async function land($: Engine, key: string): Promise<void> {
  const moved = await $.ui.focus({ requestId: PANE, key }).catch(() => ({ deny: 'failed' }))
  if (moved.deny === undefined) await update($, focus, () => key)
}

/** To the first row of the page that can be marked, or to the trash key where there is none. */
async function landOnList($: Engine): Promise<void> {
  await set($, live => ({ list: live.list + 1 }))
  const now = await read($, screen)
  const rows = itemsOf(now)
  const row =
    rows.slice(now.first).find(item => item.canMark) ?? rows.filter(item => item.canMark).at(-1)
  await land($, rowKey(now, row?.key ?? 'do-t'))
}

/** Reads the disk again and keeps the marks that still stand for a row. */
async function refresh($: Engine, notice: string): Promise<void> {
  const [sessions, trash] = await Promise.all([readSessions($), readTrash($)])
  await set($, now => {
    const next = { ...now, sessions, trash }
    const canMark = new Set(itemsOf(next).flatMap(item => (item.canMark ? [item.key] : [])))
    return {
      sessions,
      trash,
      notice,
      marked: now.marked.filter(key => canMark.has(key)),
      isBusy: false,
      isConfirming: false,
    }
  })
}

async function failed($: Engine, error: unknown): Promise<void> {
  await set($, {
    isBusy: false,
    isConfirming: false,
    notice: `Stopped: ${error instanceof Error ? error.message : String(error)}`,
  })
}

const report = (outcome: Outcome, verb: string): string => {
  const done =
    outcome.done === 0
      ? ''
      : `${verb} ${count(outcome.done, 'session')} (${formatSize(outcome.size)}).`
  const [first] = outcome.failures
  if (first === undefined) return done
  const more = outcome.failures.length - 1
  return `${done} Left alone: ${first}${more > 0 ? ` (and ${more} more)` : ''}`.trim()
}

/** Runs one change of the disk at a time, on the rows marked at that moment. */
async function act(
  $: Engine,
  working: string,
  verb: string,
  run: (now: Screen) => Promise<Outcome>,
): Promise<void> {
  const now = await read($, screen)
  if (now.isBusy || now.marked.length === 0) return
  await set($, { isBusy: true, isConfirming: false, notice: working })
  try {
    const outcome = await run(now)
    await refresh($, report(outcome, verb))
  } catch (error) {
    await failed($, error)
  }
  await landOnList($)
}

const markedIn = <T,>(rows: readonly T[], keyOf: (row: T) => string, now: Screen): T[] => {
  const marked = new Set(now.marked)
  return rows.filter(row => marked.has(keyOf(row)))
}

type Action = { hotkey: string; label: string; onPress: () => Promise<unknown>; tone?: string }

/** Cells an action takes beside its label: the focus mark, its key and the spaces around. */
const keyWidth = (action: Action): number => (action.tone === undefined ? 3 : 6)

/** How many lines the actions wrap onto, so that the list can take the rest. */
const linesOf = (actions: readonly Action[], columns: number): number => {
  let lines = 1
  let used = 0
  for (const action of actions) {
    const width = widthOf(action.label) + keyWidth(action)
    if (used > 0 && used + 1 + width > columns) {
      lines += 1
      used = width
    } else used += (used > 0 ? 1 : 0) + width
  }
  return lines
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: NAME,
      description: 'Pick old sessions and move them to a trash you can restore from',
    })
    return next(e)
  })

  on('command.run', { command: NAME }, async $ => {
    const theme = await $.config
      .list()
      .then(rows => rows.find(row => row.key === 'theme')?.value)
      .catch(() => undefined)
    await update($, focus, () => '')
    await set($, {
      ...START,
      isBusy: true,
      notice: 'Reading your sessions…',
      isPlain: String(theme).endsWith('ansi'),
    })
    const opened = await $.ui.open({
      id: PANE,
      title: 'Clean sessions',
      focus: true,
      closeOnEscape: true,
      backgroundColor: PAPER,
      rows: 30,
      columns: 90,
    })
    if (!opened.isPlaced) {
      await $.ui.close({ id: PANE })
      return { text: 'Clean sessions needs a window to draw its list in, and there is none here.' }
    }
    try {
      await refresh($, '')
    } catch (error) {
      await failed($, error)
    }
    return {}
  })

  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    await update($, focus, () => e.element ?? '')
    return moved
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await read($, screen)
    const today = await $.clock.now()
    const columns = Math.max(30, e.props.bodyColumns)
    const items = itemsOf(now)
    const marked = new Set(now.marked)
    const picked = items.filter(item => marked.has(item.key))
    const isTrash = now.mode === 'trash'

    const actions: Action[] = []
    const add = (hotkey: string, label: string, onPress: Action['onPress'], tone?: string) =>
      actions.push({ hotkey, label, onPress, ...(tone === undefined ? {} : { tone }) })
    const mark = (pick: (item: Item) => boolean) => async () => {
      await set($, live => ({
        marked: itemsOf(live).flatMap(item => (item.canMark && pick(item) ? [item.key] : [])),
        isConfirming: false,
      }))
      // The rows stay, but the keys under them come and go.
      if ((await read($, focus)).startsWith('do-')) await landOnList($)
    }
    /** For a change of which rows are listed, or in what order. */
    const relist = (change: (live: Screen) => Partial<Screen>) => async () => {
      await set($, change)
      await landOnList($)
    }

    if (now.isConfirming && picked.length > 0) {
      add('y', 'Yes, delete forever', () =>
        act($, 'Deleting…', 'Deleted forever', live =>
          deleteEntries($, markedIn(live.trash, row => row.entry, live)),
        ),
        DANGER,
      )
      add('n', 'No, keep them', relist(() => ({ isConfirming: false })), INK)
    } else {
      // Drawn while busy too: a key with no button would go to the prompt instead.
      if (picked.length > 0 && !isTrash) {
        add(
          'd',
          'Move to trash',
          () =>
            act($, 'Moving to the trash…', 'Moved to the trash:', live =>
              trashSessions($, markedIn(live.sessions, row => row.id, live)),
            ),
          ACCENT,
        )
      }
      if (picked.length > 0 && isTrash) {
        add(
          'r',
          'Restore',
          () =>
            act($, 'Restoring…', 'Restored', live =>
              restoreEntries($, markedIn(live.trash, row => row.entry, live)),
            ),
          ACCENT,
        )
        add(
          'x',
          'Delete forever',
          async () => {
            if ((await read($, screen)).isBusy) return
            await set($, { isConfirming: true })
            // Never left on "yes": one more Enter must not delete.
            await land($, 'do-n')
          },
          DANGER,
        )
      }
      if (picked.length > 0) add('c', 'Clear', mark(() => false))
      if (items.some(item => item.canMark)) add('a', 'Select all', mark(() => true))
      if (!isTrash) {
        const empty = new Set(now.sessions.flatMap(row => (row.isEmpty ? [row.id] : [])))
        if (items.some(item => item.canMark && empty.has(item.key))) {
          add('e', 'Select empty', mark(item => empty.has(item.key)))
        }
        add(
          's',
          now.sort === 'recent' ? 'By size' : 'By date',
          relist(live => ({ sort: live.sort === 'recent' ? 'size' : 'recent', first: 0 })),
        )
        add(
          'g',
          now.scope === 'project' ? 'All projects' : 'This project',
          // Marks go with the scope: what is not on the list is never acted on.
          relist(live => ({
            scope: live.scope === 'project' ? 'all' : 'project',
            first: 0,
            marked: [],
            notice: '',
          })),
        )
      }
      add(
        't',
        isTrash ? 'Sessions' : now.trash.length === 0 ? 'Trash' : `Trash (${now.trash.length})`,
        relist(live => ({
          mode: live.mode === 'trash' ? 'sessions' : 'trash',
          first: 0,
          marked: [],
          notice: '',
        })),
      )
    }

    // Paging, not scrolling: the arrows walk the rows only while all of it fits.
    const isRoomy = e.props.scroll.bodyRows >= 16
    const chrome =
      3 +
      linesOf(actions.filter(action => action.tone === undefined), columns) +
      1 + // the main actions, or the room kept for them so that marking moves nothing
      (isRoomy ? 2 : 0)
    const size = Math.max(3, e.props.scroll.bodyRows - chrome)
    const pages = Math.max(1, Math.ceil(items.length / size))
    const page = Math.min(Math.floor(now.first / size), pages - 1)
    const shown = items.slice(page * size, (page + 1) * size)
    const turn = (to: number) => async () => {
      await set($, { first: to * size })
      await landOnList($)
    }
    const toggle = (key: string) => () =>
      set($, live =>
        live.isBusy
          ? {}
          : {
              marked: live.marked.includes(key)
                ? live.marked.filter(one => one !== key)
                : [...live.marked, key],
              isConfirming: false,
            },
      )

    const quiet = now.isPlain ? INK : QUIET
    const lit = e.props.isFocused ? await read($, focus) : ''
    const bytes = (list: readonly Item[]) => formatSize(list.reduce((sum, one) => sum + one.size, 0))
    const largest = items.reduce((most, one) => Math.max(most, one.size), 1)
    const first = shown.find(item => item.canMark)?.key

    // A docked pane can be narrow: there the title matters more than the rest.
    const withProject = (isTrash || now.scope === 'all') && columns >= 56
    const projectWidth = withProject ? Math.min(20, Math.floor(columns / 5)) : 0
    const withBar = columns >= 72

    const keyOf = (item: Item): string => rowKey(now, item.key)

    const nameOf = (item: Item): string => {
      const mark = item.canMark ? (marked.has(item.key) ? '[x]' : '[ ]') : '-'
      const about = [item.project, formatSize(item.size), formatDate(item.at, today), item.tag]
      return `${mark} ${item.title} · ${about.filter(Boolean).join(' · ')}`
    }

    const row = (item: Item) => {
      const isMarked = marked.has(item.key)
      const isLit = lit === keyOf(item)
      const ink = isLit ? PAPER : INK
      const soft = isLit ? PAPER : quiet
      const glyph = item.canMark ? (isMarked ? '■' : '□') : '•'
      return (
        <Box
          flexDirection="row"
          width={columns - 2}
          columnGap={1}
          {...(isLit ? { backgroundColor: ACCENT } : {})}
        >
          <Text color={isLit ? PAPER : isMarked ? ACCENT : quiet}>{glyph}</Text>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text color={item.canMark ? ink : soft} bold={isMarked} wrap="truncate-end">
              {item.title}
            </Text>
          </Box>
          {item.tag !== '' && (
            <Box flexShrink={0}>
              <Text color={isLit ? PAPER : ACCENT}>{item.tag}</Text>
            </Box>
          )}
          {withProject && (
            <Box width={projectWidth} flexShrink={0}>
              <Text color={soft} wrap="truncate-end">
                {clip(item.project, projectWidth)}
              </Text>
            </Box>
          )}
          {withBar && (
            <Box width={BAR} flexShrink={0}>
              <Text color={isLit ? PAPER : ACCENT}>{bar(item.size / largest, BAR)}</Text>
            </Box>
          )}
          <Box width={7} flexShrink={0} justifyContent="flex-end">
            <Text color={soft}>{formatSize(item.size)}</Text>
          </Box>
          <Box width={8} flexShrink={0} justifyContent="flex-end">
            <Text color={soft}>{formatDate(item.at, today)}</Text>
          </Box>
        </Box>
      )
    }

    // The key is drawn here, not by the surface: its own mark has a colon in the
    // terminal's color, which cannot be read on every paper.
    // One with a tone is what the marks are for, and stands out as a filled key.
    const keycap = (action: Action, key = `do-${action.hotkey}`) => {
      const { tone, label } = action
      const isLit = lit === key
      const letter = action.hotkey.toUpperCase()
      return (
        <Button key={key} hotkey={action.hotkey} label={label} onPress={action.onPress}>
          <Box flexDirection="row" {...(isLit ? { backgroundColor: tone ?? ACCENT } : {})}>
            {tone === undefined ? (
              <Text bold color={isLit ? PAPER : ACCENT}>
                {letter}
              </Text>
            ) : (
              <Text bold color={PAPER} backgroundColor={tone}>{` ${letter} `}</Text>
            )}
            <Text bold={tone !== undefined} color={isLit ? PAPER : tone === undefined ? quiet : INK}>
              {tone === undefined ? ` ${label}` : ` ${label} `}
            </Text>
          </Box>
        </Button>
      )
    }
    const main = actions.filter(action => action.tone !== undefined)
    const others = actions.filter(action => action.tone === undefined)

    const status = now.isConfirming
      ? `Delete ${picked.length} forever? This cannot be undone.`
      : now.notice !== ''
        ? now.notice
        : picked.length > 0
          ? `${picked.length} selected · ${bytes(picked)}`
          : ''
    const where = isTrash ? 'Trash' : now.scope === 'all' ? 'All projects' : 'This project'

    return (
      <Box flexDirection="column" width={columns}>
        <Box flexDirection="row" justifyContent="space-between" width={columns}>
          <Text bold color={PAPER} backgroundColor={isTrash ? DANGER : ACCENT}>
            {` ${where} `}
          </Text>
          <Text color={quiet}>{`${count(items.length, 'session')} · ${bytes(items)} `}</Text>
        </Box>
        {isRoomy && <Text color={INK}> </Text>}
        {items.length === 0 && !now.isBusy && (
          <Text color={quiet}>{isTrash ? ' The trash is empty.' : ' No sessions here.'}</Text>
        )}
        {shown.map(item =>
          item.canMark ? (
            <Button
              key={keyOf(item)}
              label={nameOf(item)}
              onPress={toggle(item.key)}
              {...(item.key === first ? { autoFocus: true as const } : {})}
            >
              {row(item)}
            </Button>
          ) : (
            <Box paddingLeft={1}>{row(item)}</Box>
          ),
        )}
        {isRoomy && <Text color={INK}> </Text>}
        <Box flexDirection="row" justifyContent="space-between" width={columns} height={1}>
          <Box flexShrink={1} minWidth={0} paddingLeft={1}>
            <Text bold color={now.isConfirming ? DANGER : INK} wrap="truncate-end">
              {status === '' ? ' ' : status}
            </Text>
          </Box>
          {pages > 1 && (
            <Box flexDirection="row" flexShrink={0}>
              {page > 0 &&
                keycap({ hotkey: 'p', label: 'Prev', onPress: turn(page - 1) }, 'previous')}
              <Text color={quiet}>{` ${page + 1}/${pages} `}</Text>
              {page < pages - 1 &&
                keycap({ hotkey: 'n', label: 'Next', onPress: turn(page + 1) }, 'next')}
            </Box>
          )}
        </Box>
        <Box flexDirection="row" columnGap={1} height={1}>
          {main.length === 0 ? <Text color={INK}> </Text> : main.map(action => keycap(action))}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          {others.map(action =>
            // With no row to land on, this is where the keyboard goes.
            action.hotkey === 't' && first === undefined
              ? keycap(action, rowKey(now, 'do-t'))
              : keycap(action),
          )}
        </Box>
        <Box paddingLeft={1}>
          <Text color={quiet} wrap="truncate-end">
            ↑↓ move · Enter select · Esc close
          </Text>
        </Box>
      </Box>
    )
  })
}
