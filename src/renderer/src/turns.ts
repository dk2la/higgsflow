/** Lets one thing be done at a time. What is `late` waits until nothing else does. */
export class Turns {
  readonly #waiting: (() => Promise<void>)[] = []
  readonly #late: (() => Promise<void>)[] = []
  #isBusy = false

  take<Outcome>(work: () => Promise<Outcome>, late = false): Promise<Outcome> {
    return new Promise((done, failed) => {
      (late ? this.#late : this.#waiting).push(() => work().then(done, failed))
      if (!this.#isBusy) void this.#goOn()
    })
  }

  async #goOn(): Promise<void> {
    this.#isBusy = true
    for (let next; (next = this.#waiting.shift() ?? this.#late.shift());) await next()
    this.#isBusy = false
  }
}
