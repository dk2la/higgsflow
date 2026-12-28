/** Each question to Higgsfield is a process of its CLI. */
const AT_ONCE = 4

/** Asks Higgsfield, a few questions at a time and none twice at once. */
export class FewAtOnce<Answer> {
  /** Waiting or being asked, by what makes a question the same as another. */
  readonly #asked = new Map<string, Promise<Answer>>()
  readonly #waiting = new Map<string, () => void>()
  #busy = 0
  #stopped = false

  /** Gives what `question` gives. With `first`, somebody waits for it, and it goes before the others. */
  ask(key: string, question: () => Promise<Answer>, first = false): Promise<Answer> {
    let asked = this.#asked.get(key)
    if (!asked) {
      asked = new Promise<void>((begin) => { this.#waiting.set(key, begin) })
        .then(question)
        .finally(() => {
          this.#asked.delete(key)
          this.#busy--
          this.#goOn()
        })
      this.#asked.set(key, asked)
    }
    this.#goOn(first ? key : undefined)
    return asked
  }

  /** Begins no more. Those that wait are never asked, and never answered. */
  stop(): void {
    this.#stopped = true
  }

  #goOn(first?: string): void {
    const begin = first === undefined ? undefined : this.#waiting.get(first)
    if (first !== undefined && begin) {
      // To the front of those that wait.
      const others = [...this.#waiting].filter(([key]) => key !== first)
      this.#waiting.clear()
      for (const [key, each] of [[first, begin] as const, ...others]) this.#waiting.set(key, each)
    }
    while (!this.#stopped && this.#busy < AT_ONCE) {
      const [next] = this.#waiting
      if (!next) return
      this.#waiting.delete(next[0])
      this.#busy++
      next[1]()
    }
  }
}
