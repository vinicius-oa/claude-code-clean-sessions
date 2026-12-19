/** Cells a character takes in a terminal: 0, 1 or 2. Close enough for titles. */
const cells = (char: string): number => {
  const code = char.codePointAt(0) ?? 0
  if (/\p{Mark}/u.test(char) || code === 0x200d) return 0
  const isWide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    /\p{Emoji_Presentation}/u.test(char)
  return isWide ? 2 : 1
}

export const widthOf = (text: string): number =>
  [...text].reduce((sum, char) => sum + cells(char), 0)

/** One line of plain text: no control characters, single spaces. */
export const oneLine = (text: string): string =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()

/** Cuts to `width` cells, with an ellipsis where it cut. */
export const clip = (text: string, width: number): string => {
  if (width <= 0) return ''
  if (widthOf(text) <= width) return text
  let out = ''
  let used = 0
  for (const char of text) {
    const next = cells(char)
    if (used + next > width - 1) break
    out += char
    used += next
  }
  return `${out}…`
}

export const formatSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1023.5 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/** `Dec 19`, or `Dec 2025` for another year. Always at most 8 cells. */
export const formatDate = (ms: number, now: number): string => {
  const date = new Date(ms)
  const month = MONTHS[date.getMonth()] ?? ''
  return date.getFullYear() === new Date(now).getFullYear()
    ? `${month} ${String(date.getDate()).padStart(2, ' ')}`
    : `${month} ${date.getFullYear()}`
}

export const count = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`

const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']

/** A bar of up to `width` cells. What is not nothing shows at least a sliver. */
export const bar = (share: number, width: number): string => {
  const eighths = Math.max(share > 0 ? 1 : 0, Math.round(Math.min(1, share) * width * 8))
  return '█'.repeat(Math.floor(eighths / 8)) + (EIGHTHS[eighths % 8] ?? '')
}
