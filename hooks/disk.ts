import type { EngineInterface, FsEntry } from 'claude-code'

import type { Lock, SessionRow, TrashRow } from '../types'
import { readFacts } from './transcript'

type Engine = EngineInterface

const TRASH = 'clean-sessions-trash'
const MANIFEST = 'manifest.json'
const WINDOW = 64 * 1024
const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const isMissing = (error: unknown): boolean => /ENOENT/.test(messageOf(error))

/** Claude Code's configuration folder. Always absolute: project folders start with `-`. */
export async function configDir($: Engine): Promise<string> {
  const set = await $.env.get('CLAUDE_CONFIG_DIR')
  if (set) return set.replace(/[\\/]+$/, '')
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  if (!home) throw new Error('could not find your home folder')
  return `${home.replace(/[\\/]+$/, '')}/.claude`
}

/** A folder's entries; none where the folder is not there. Other failures reject. */
async function list($: Engine, path: string): Promise<FsEntry[]> {
  try {
    return await $.fs.list(path)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

type Tree = { files: { path: string; size: number }[]; dirs: string[]; hasOther: boolean }

/** Every file beneath `root`, as paths under `base`, and the folders, deepest last. */
async function walk($: Engine, base: string, root: string): Promise<Tree> {
  const tree: Tree = { files: [], dirs: [], hasOther: false }
  const queue = [root]
  while (queue.length > 0) {
    const dir = queue.shift() as string
    const entries = await list($, `${base}/${dir}`)
    tree.dirs.push(dir)
    for (const entry of entries) {
      const path = `${dir}/${entry.name}`
      if (entry.kind === 'dir') queue.push(path)
      else {
        tree.files.push({ path, size: entry.size })
        if (entry.kind === 'other') tree.hasOther = true
      }
    }
  }
  return tree
}

/** Removes folders that are empty, deepest first. One that is not stays. */
async function removeEmpty($: Engine, base: string, dirs: readonly string[]): Promise<void> {
  for (const dir of [...dirs].reverse()) {
    await $.fs.remove(`${base}/${dir}`).catch(() => undefined)
  }
}

async function inBatches<T, R>(
  items: readonly T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = []
  for (let at = 0; at < items.length; at += size) {
    out.push(...(await Promise.all(items.slice(at, at + size).map(run))))
  }
  return out
}

/**
 * The sessions some Claude Code process has open, this one included. Claude
 * Code keeps one file per process. One that cannot be read fails the call:
 * without it, "not open" would be a guess.
 */
async function readLocks($: Engine, config: string): Promise<Map<string, Lock>> {
  const locks = new Map<string, Lock>()
  for (const entry of await list($, `${config}/sessions`)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    const text = await $.fs.read(`${config}/sessions/${entry.name}`).catch(error => {
      if (isMissing(error)) return '{}' // that process ended meanwhile
      throw error
    })
    const id = (JSON.parse(text) as { sessionId?: unknown }).sessionId
    if (typeof id === 'string') locks.set(id, 'open')
  }
  locks.set(await $.session.id(), 'current')
  return locks
}

/** What moves with a transcript: its own folder and its file edit history. */
async function sideTrees($: Engine, config: string, slug: string, id: string): Promise<Tree> {
  const trees = await Promise.all([
    walk($, config, `projects/${slug}/${id}`),
    walk($, config, `file-history/${id}`),
  ])
  return {
    files: trees.flatMap(tree => tree.files),
    dirs: trees.flatMap(tree => tree.dirs),
    hasOther: trees.some(tree => tree.hasOther),
  }
}

const nameOf = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

async function readSession(
  $: Engine,
  config: string,
  slug: string,
  entry: FsEntry,
  id: string,
): Promise<SessionRow> {
  const path = `${config}/projects/${slug}/${entry.name}`
  const isWhole = entry.size <= WINDOW
  const head = await $.fs.read(path, { offset: 0, length: WINDOW })
  const tail = isWhole ? head : await $.fs.read(path, { offset: entry.size - WINDOW, length: WINDOW })
  const facts = readFacts(head, tail, isWhole)
  const side = await sideTrees($, config, slug, id)
  return {
    id,
    slug,
    title: facts.title ?? (facts.isEmpty ? '(empty)' : '(no title)'),
    project: facts.cwd === undefined ? slug : nameOf(facts.cwd),
    usedAt: entry.mtimeMs,
    transcriptSize: entry.size,
    size: entry.size + side.files.reduce((sum, file) => sum + file.size, 0),
    isEmpty: facts.isEmpty,
    isHere: false,
  }
}

export async function readSessions($: Engine): Promise<SessionRow[]> {
  const config = await configDir($)
  const locks = await readLocks($, config)
  const slugs = (await list($, `${config}/projects`)).filter(entry => entry.kind === 'dir')
  const found = (
    await inBatches(slugs, 8, async ({ name: slug }) =>
      (await list($, `${config}/projects/${slug}`)).flatMap(entry => {
        const id = entry.kind === 'file' ? SESSION_FILE.exec(entry.name)?.[1] : undefined
        return id === undefined ? [] : [{ slug, entry, id }]
      }),
    )
  ).flat()

  const current = await $.session.id()
  const root = await $.session.root()
  const here =
    found.find(one => one.id === current)?.slug ?? root.replace(/[^A-Za-z0-9]/g, '-')

  const rows = await inBatches(found, 8, async one =>
    // One that cannot be read is left out: what is not shown cannot be marked.
    readSession($, config, one.slug, one.entry, one.id).catch(() => undefined),
  )
  return rows.flatMap(row => {
    if (row === undefined) return []
    const lock = locks.get(row.id)
    const placed = { ...row, isHere: row.slug === here }
    return [lock === undefined ? placed : { ...placed, lock }]
  })
}

type Manifest = {
  version: 1
  id: string
  title: string
  project: string
  trashedAt: number
  size: number
  /** Paths under the configuration folder, the transcript last. */
  files: string[]
}

/** Only what this plugin moves: nothing outside these two places, no way up. */
const isOurs = (path: unknown, id: string): path is string => {
  if (typeof path !== 'string' || path.includes('\\')) return false
  const parts = path.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) return false
  return parts[0] === 'file-history'
    ? parts[1] === id && parts.length > 2
    : parts[0] === 'projects' &&
        ((parts.length === 3 && parts[2] === `${id}.jsonl`) ||
          (parts.length > 3 && parts[2] === id))
}

async function readManifest($: Engine, dir: string): Promise<Manifest> {
  const raw = JSON.parse(await $.fs.read(`${dir}/${MANIFEST}`)) as Partial<Manifest>
  const { version, id, files } = raw
  if (version !== 1 || typeof id !== 'string' || !SESSION_ID.test(id)) {
    throw new Error('its manifest is not one this version wrote')
  }
  if (!Array.isArray(files) || files.length === 0 || !files.every(file => isOurs(file, id))) {
    throw new Error('its manifest names files outside the session')
  }
  return {
    version,
    id,
    files,
    title: String(raw.title ?? id),
    project: String(raw.project ?? ''),
    trashedAt: Number(raw.trashedAt) || 0,
    size: Number(raw.size) || 0,
  }
}

/** Moves files in order. Where one fails, puts back those that went, then rejects. */
async function moveAll(
  $: Engine,
  files: readonly string[],
  from: string,
  to: string,
): Promise<void> {
  const moved: string[] = []
  try {
    for (const file of files) {
      await $.fs.rename(`${from}/${file}`, `${to}/${file}`)
      moved.push(file)
    }
  } catch (error) {
    let stuck = 0
    for (const file of moved.reverse()) {
      await $.fs.rename(`${to}/${file}`, `${from}/${file}`).catch(() => (stuck += 1))
    }
    throw new Error(
      stuck === 0
        ? messageOf(error)
        : `${messageOf(error)}; ${stuck} of its files are still in ${to}`,
    )
  }
}

async function trashSession($: Engine, config: string, row: SessionRow): Promise<void> {
  const transcript = `projects/${row.slug}/${row.id}.jsonl`
  const now = await $.fs.stat(`${config}/${transcript}`)
  if (now.isLink || now.kind !== 'file') throw new Error('its transcript is not a plain file')
  if (now.size !== row.transcriptSize || Math.abs(now.mtimeMs - row.usedAt) > 1) {
    throw new Error('it was used after this list was read')
  }
  const side = await sideTrees($, config, row.slug, row.id)
  if (side.hasOther) throw new Error('its folder holds a link, which cannot be moved safely')

  const trashedAt = await $.clock.now()
  const entry = `${config}/${TRASH}/${trashedAt}-${row.id}`
  const files = [...side.files.map(file => file.path), transcript]
  const manifest: Manifest = {
    version: 1,
    id: row.id,
    title: row.title,
    project: row.project,
    trashedAt,
    size: row.size,
    files,
  }
  // Written first: if the app dies half way, the entry still says what goes where.
  await $.fs.write(`${entry}/${MANIFEST}`, JSON.stringify(manifest, null, 2))
  try {
    await moveAll($, files, config, `${entry}/files`)
  } catch (error) {
    const left = await walk($, entry, 'files')
    if (left.files.length === 0) {
      await removeEmpty($, entry, left.dirs)
      await $.fs.remove(`${entry}/${MANIFEST}`).catch(() => undefined)
      await $.fs.remove(entry).catch(() => undefined)
    }
    throw error
  }
  await removeEmpty($, config, side.dirs)
}

export type Outcome = { done: number; size: number; failures: string[] }

async function each<T extends { title: string; size: number }>(
  rows: readonly T[],
  run: (row: T) => Promise<void>,
): Promise<Outcome> {
  const outcome: Outcome = { done: 0, size: 0, failures: [] }
  for (const row of rows) {
    try {
      await run(row)
      outcome.done += 1
      outcome.size += row.size
    } catch (error) {
      outcome.failures.push(`"${row.title}": ${messageOf(error)}`)
    }
  }
  return outcome
}

export async function trashSessions($: Engine, rows: readonly SessionRow[]): Promise<Outcome> {
  const config = await configDir($)
  return each(rows, async row => {
    // Asked again for each: a session may have been opened since the list was read.
    if ((await readLocks($, config)).has(row.id)) throw new Error('it is open')
    await trashSession($, config, row)
  })
}

export async function readTrash($: Engine): Promise<TrashRow[]> {
  const trash = `${await configDir($)}/${TRASH}`
  const entries = (await list($, trash)).filter(entry => entry.kind === 'dir')
  const rows = await inBatches(entries, 8, async ({ name }): Promise<TrashRow> => {
    try {
      const { title, project, trashedAt, size } = await readManifest($, `${trash}/${name}`)
      return { entry: name, title, project, trashedAt, size, isRestorable: true }
    } catch {
      return {
        entry: name,
        title: `(cannot be restored) ${name}`,
        project: '',
        trashedAt: Number(name.split('-')[0]) || 0,
        size: 0,
        isRestorable: false,
      }
    }
  })
  return rows.sort((a, b) => b.trashedAt - a.trashedAt)
}

export async function restoreEntries($: Engine, rows: readonly TrashRow[]): Promise<Outcome> {
  const config = await configDir($)
  return each(rows, async row => {
    const entry = `${config}/${TRASH}/${row.entry}`
    const { files } = await readManifest($, entry)
    const here = new Set((await walk($, entry, 'files')).files.map(file => file.path))
    const back = files.filter(file => here.has(`files/${file}`))
    for (const file of back) {
      if (await $.fs.exists(`${config}/${file}`)) {
        throw new Error('a file of that session is already in place')
      }
    }
    await moveAll($, back, `${entry}/files`, config)
    await deleteEntry($, entry)
  })
}

async function deleteEntry($: Engine, entry: string): Promise<void> {
  const tree = await walk($, entry, 'files')
  for (const file of tree.files) await $.fs.remove(`${entry}/${file.path}`)
  await removeEmpty($, entry, tree.dirs)
  // Last, so that an entry cut short is still listed and can be deleted again.
  await $.fs.remove(`${entry}/${MANIFEST}`).catch(error => {
    if (!isMissing(error)) throw error
  })
  await $.fs.remove(entry)
}

export async function deleteEntries($: Engine, rows: readonly TrashRow[]): Promise<Outcome> {
  const trash = `${await configDir($)}/${TRASH}`
  return each(rows, row => deleteEntry($, `${trash}/${row.entry}`))
}
