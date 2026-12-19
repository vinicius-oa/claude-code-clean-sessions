/** Why a session cannot be marked. */
export type Lock = 'current' | 'open'

/** One saved session, as the list shows it. */
export type SessionRow = {
  id: string
  /** The folder under `projects/` that holds it. */
  slug: string
  title: string
  /** The last part of the folder the session ran in. */
  project: string
  /** Last write of the transcript, in milliseconds. */
  usedAt: number
  /** Bytes of the transcript alone: what a later change is told by. */
  transcriptSize: number
  /** Bytes of everything that moves with the session. */
  size: number
  isEmpty: boolean
  isHere: boolean
  lock?: Lock
}

/** One session in the trash. */
export type TrashRow = {
  /** The entry's folder name in the trash. */
  entry: string
  title: string
  project: string
  trashedAt: number
  size: number
  isRestorable: boolean
}

export type Screen = {
  mode: 'sessions' | 'trash'
  scope: 'project' | 'all'
  sort: 'recent' | 'size'
  /** Index of the first row on the page. */
  first: number
  /** Counts the lists drawn since the panel opened: see `rowKey`. */
  list: number
  sessions: SessionRow[]
  trash: TrashRow[]
  /** Session ids, or trash entries in trash mode. */
  marked: string[]
  notice: string
  isBusy: boolean
  /** True while "delete forever" waits for its yes. */
  isConfirming: boolean
  /** True in the 16-color themes, whose gray is too faint to read on their paper. */
  isPlain: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'clean-sessions': { screen: Shaped<Screen>; focus: string }
  }
}
