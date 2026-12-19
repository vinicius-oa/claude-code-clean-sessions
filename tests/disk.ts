import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'

export const ROOT = '/home/me/.claude'
export const NOW = Date.UTC(2026, 11, 19, 12)
const DAY = 86_400_000

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type File = { text: string; mtimeMs: number }

/** A refusal is how a hook makes the call on `$` reject, as a failing disk does. */
const fail = (op: string, code = 'ENOENT') => ({ deny: `${op} failed: ${code}` })

/** A disk in memory that answers `$.fs` as the engine does, folders included. */
export class Disk {
  files = new Map<string, File>()
  links = new Set<string>()
  dirs = new Set<string>()
  /** A path whose move fails, to play a disk that gives up half way. */
  failRenameOf: string | undefined

  put(path: string, text: string, mtimeMs = NOW - DAY): void {
    const full = `${ROOT}/${path}`
    this.files.set(full, { text, mtimeMs })
    this.addDirs(full)
  }

  addDirs(full: string): void {
    const parts = full.split('/')
    for (let at = parts.length - 1; at > 1; at -= 1) this.dirs.add(parts.slice(0, at).join('/'))
  }

  /** What is there, as paths under the configuration folder. */
  paths(under = ''): string[] {
    const start = `${ROOT}/${under}`
    return [...this.files.keys()].filter(path => path.startsWith(start)).map(path => path.slice(ROOT.length + 1)).sort()
  }

  children(dir: string): string[] {
    const names = new Set<string>()
    for (const path of [...this.files.keys(), ...this.dirs, ...this.links]) {
      if (path.startsWith(`${dir}/`)) names.add(path.slice(dir.length + 1).split('/')[0] as string)
    }
    return [...names]
  }

  mount(on: On): void {
    on('fs.list', (_, e) => {
      if (!this.dirs.has(e.path)) return fail('fs.list')
      return {
        value: this.children(e.path).map(name => {
          const path = `${e.path}/${name}`
          const file = this.files.get(path)
          const isLink = this.links.has(path)
          return {
            name,
            kind: isLink ? ('other' as const) : file ? ('file' as const) : ('dir' as const),
            size: file?.text.length ?? 0,
            mtimeMs: file?.mtimeMs ?? 0,
            isLink,
          }
        }),
      }
    })
    on('fs.read', (_, e) => {
      const file = this.files.get(e.path)
      if (file === undefined) return fail('fs.read')
      const from = e.offset ?? 0
      return { value: file.text.slice(from, e.length === undefined ? undefined : from + e.length) }
    })
    on('fs.stat', (_, e) => {
      const file = this.files.get(e.path)
      if (file === undefined) return fail('fs.stat')
      return { value: { kind: 'file' as const, size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } }
    })
    on('fs.exists', (_, e) => ({ value: this.files.has(e.path) || this.dirs.has(e.path) }))
    on('fs.write', (_, e) => {
      this.files.set(e.path, { text: e.text, mtimeMs: NOW })
      this.addDirs(e.path)
      return { value: undefined }
    })
    on('fs.rename', (_, e) => {
      if (this.failRenameOf !== undefined && e.from.endsWith(this.failRenameOf)) {
        return fail('fs.rename', 'EIO')
      }
      const file = this.files.get(e.from)
      if (file === undefined) return fail('fs.rename')
      this.files.delete(e.from)
      this.files.set(e.to, file)
      this.addDirs(e.to)
      return { value: undefined }
    })
    on('fs.remove', (_, e) => {
      if (this.files.delete(e.path)) return { value: undefined }
      if (!this.dirs.has(e.path)) return fail('fs.remove')
      if (this.children(e.path).length > 0) return fail('fs.remove', 'ENOTEMPTY')
      this.dirs.delete(e.path)
      return { value: undefined }
    })
  }
}

export const line = (row: object): string => `${JSON.stringify(row)}\n`

export const transcript = (title: string, cwd = '/work/shop'): string =>
  line({ type: 'user', cwd, message: { content: `first words of ${title}` } }) +
  line({ type: 'assistant', cwd, message: { content: [] } }) +
  line({ type: 'ai-title', aiTitle: title })

export const CURRENT = id(1)

/** A usual home: this session, two old ones, one open elsewhere, one empty, another project. */
export const usual = (): Disk => {
  const disk = new Disk()
  disk.put(`projects/-work-shop/${CURRENT}.jsonl`, transcript('Now'), NOW)
  disk.put(`projects/-work-shop/${id(2)}.jsonl`, transcript('Fix the cart'), NOW - 2 * DAY)
  disk.put(`projects/-work-shop/${id(2)}/tool-results/a.txt`, 'x'.repeat(5000))
  disk.put(`projects/-work-shop/${id(2)}/subagents/agent.jsonl`, '{}')
  disk.put(`file-history/${id(2)}/v1`, 'old code')
  disk.put(`projects/-work-shop/${id(3)}.jsonl`, transcript('Add tests'), NOW - 3 * DAY)
  disk.put(`projects/-work-shop/${id(4)}.jsonl`, transcript('Open elsewhere'), NOW - 4 * DAY)
  disk.put(`projects/-work-shop/${id(5)}.jsonl`, line({ type: 'mode', mode: 'default' }), NOW - 5 * DAY)
  disk.put('projects/-work-shop/memory/MEMORY.md', 'keep me')
  disk.put(`projects/-work-blog/${id(6)}.jsonl`, transcript('Write a post', '/work/blog'), NOW - DAY)
  disk.put('sessions/10.json', JSON.stringify({ pid: 10, sessionId: CURRENT }))
  disk.put('sessions/11.json', JSON.stringify({ pid: 11, sessionId: id(4) }))
  return disk
}

/** Stands for the engine beneath the plugin. Returns the keys it was asked to focus, in order. */
export const engine = (on: On, disk: Disk, hasWindow = true): string[] => {
  const focused: string[] = []
  disk.mount(on)
  mock.env(on, { HOME: '/home/me' })
  mock.clock(on, { now: NOW })
  on('session.id', () => ({ value: CURRENT }))
  on('session.root', () => ({ value: '/work/shop' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'clean-sessions' } }))
  on('ui.open', () => ({
    value: hasWindow ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'no-surface' },
  }))
  on('config.list', () => ({ value: [] }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.focus', { plugin: '*' }, (_, e) => {
    if (e.element !== undefined) focused.push(e.element)
    return {}
  })
  return focused
}
