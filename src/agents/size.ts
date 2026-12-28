/**
 * What one answer may take. Claude Code refuses more than 25,000 tokens, and other programs lose the thread long before. An id
 * takes a token for about every two bytes and other text for about four, so this stays well below that, whatever the answer holds.
 */
export const MOST_BYTES = 30_000

export const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

/** The text from this character on, as much as fits. `next` is where the rest begins, if there is any. */
export function partOf(text: string, from: number, bytes: number): { part: string; next: number | null } {
  let end = Math.min(text.length, from + bytes)
  // Letters outside of English take more bytes than one.
  while (end > from + 1 && bytesOf(text.slice(from, end)) > bytes) end = from + Math.floor((end - from) * 0.9)
  // Not between the halves of an emoji.
  if (end < text.length && end > from + 1 && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
  return { part: text.slice(from, end), next: end < text.length ? end : null }
}

/** The beginning of a long text. The dots say that there is more. */
export function shorten(text: string, bytes: number): string {
  const { part, next } = partOf(text, 0, bytes)
  return next === null ? part : `${part}…`
}

/** The name of anything, which may be of any length: somebody else may have written it. */
export const nameOf = ({ name }: { name: string }): string => shorten(name, 120)
export const named = (thing: { id: string; name: string }) => ({ id: thing.id, name: nameOf(thing) })

/** What is left of an answer, or of a part of it. */
export class Room {
  #left: number

  constructor(bytes: number) {
    this.#left = bytes
  }

  /**
   * As many of the items as fit, described one after another and beginning at `from`. There is always at least one, so that
   * somebody who asks on gets to the end. `next` is the first that did not fit.
   */
  fill<Item, Made>(items: readonly Item[], describe: (item: Item) => Made, from = 0): { shown: Made[]; next: number | null } {
    const shown: Made[] = []
    for (let index = from; index < items.length; index++) {
      const made = describe(items[index]!)
      const bytes = bytesOf(made) + 1
      if (shown.length && bytes > this.#left) return { shown, next: index }
      this.#left -= bytes
      shown.push(made)
    }
    return { shown, next: null }
  }
}

/**
 * A list as a field of an answer: nothing when it is empty, and with how many are left out when it does not fit, so `results`
 * comes with `moreResults`.
 */
export function listed<Item>(field: string, items: readonly Item[], bytes: number, describe: (item: Item) => unknown): Record<string, unknown> {
  if (!items.length) return {}
  const { shown } = new Room(bytes).fill(items, describe)
  const left = items.length - shown.length
  return { [field]: shown, ...(left && { [`more${field[0]!.toUpperCase()}${field.slice(1)}`]: left }) }
}
