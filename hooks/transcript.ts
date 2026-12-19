import { oneLine } from './format'

type Row = Record<string, unknown>

const parse = (line: string): Row | undefined => {
  if (!line.startsWith('{')) return undefined
  try {
    const row: unknown = JSON.parse(line)
    return typeof row === 'object' && row !== null ? (row as Row) : undefined
  } catch {
    return undefined // a line the read cut, or a half-written last line
  }
}

const textOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const text = oneLine(value)
  return text === '' ? undefined : text
}

/** What the person typed, or undefined for notes the app wrote as them. */
const promptOf = (row: Row): string | undefined => {
  if (row.type !== 'user' || row.isMeta === true || row.isSidechain === true) return undefined
  const content = (row.message as Row | undefined)?.content
  const blocks: unknown[] = Array.isArray(content) ? content : [{ type: 'text', text: content }]
  for (const block of blocks as Row[]) {
    if (block?.type !== 'text') continue
    const text = textOf(block.text)
    // Commands and reminders are stored as tagged text: never a title.
    if (text !== undefined && !text.startsWith('<')) return text
  }
  return undefined
}

export type Facts = { title?: string; cwd?: string; isEmpty: boolean }

/**
 * Reads what the list shows from the two ends of a transcript. The title is
 * written again as the session goes on, so the last one wins. `isWhole` says
 * `head` is the entire file: only then can a session be called empty.
 */
export const readFacts = (head: string, tail: string, isWhole: boolean): Facts => {
  let cwd: string | undefined
  let firstPrompt: string | undefined
  let hasReply = false
  for (const line of head.split('\n')) {
    const row = parse(line)
    if (row === undefined) continue
    if (cwd === undefined && typeof row.cwd === 'string') cwd = row.cwd
    firstPrompt ??= promptOf(row)
    if (row.type === 'assistant') hasReply = true
  }

  let custom: string | undefined
  let written: string | undefined
  let lastPrompt: string | undefined
  for (const line of tail.split('\n')) {
    if (!/"type":\s*"(custom-title|ai-title|last-prompt)"/.test(line)) continue
    const row = parse(line)
    if (row?.type === 'custom-title') custom = textOf(row.customTitle) ?? custom
    if (row?.type === 'ai-title') written = textOf(row.aiTitle) ?? written
    if (row?.type === 'last-prompt') lastPrompt = textOf(row.lastPrompt) ?? lastPrompt
  }

  return {
    title: custom ?? written ?? firstPrompt ?? lastPrompt,
    cwd,
    isEmpty: isWhole && !hasReply && firstPrompt === undefined && lastPrompt === undefined,
  }
}
