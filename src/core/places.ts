/** Lets a few be on their way at once. The others wait, in the order in which they came. */
export class Places {
  readonly #count: number
  /** In milliseconds: after that one no longer holds up the others, because it may never end. */
  readonly #longest: number
  readonly #waiting: (() => void)[] = []
  #taken = 0

  constructor(count: number, longest: number) {
    this.#count = count
    this.#longest = longest
  }

  /** Waits for a place, and gives what frees it. */
  async take(): Promise<() => void> {
    if (this.#taken < this.#count) return this.occupy()
    // Whoever frees one takes it for the next, so that nobody comes between them.
    return new Promise((resolve) => { this.#waiting.push(() => resolve(this.occupy())) })
  }

  /** The same for one that is on its way already, also if there is no place. */
  occupy(): () => void {
    this.#taken++
    let isTaken = true
    const free = () => {
      clearTimeout(timer)
      if (!isTaken) return
      isTaken = false
      this.#taken--
      while (this.#taken < this.#count && this.#waiting.length) this.#waiting.shift()!()
    }
    const timer = setTimeout(free, this.#longest)
    timer.unref()
    return free
  }
}
