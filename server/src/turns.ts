/** Has work wait for the work before it of the same key, and for no other. */
export class Turns {
  /** How many keys have work under way. */
  get size(): number {
    return this.last.size
  }

  private readonly last = new Map<string, Promise<unknown>>()

  async take<T>(key: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.last.get(key) ?? Promise.resolve()).then(work)
    // A failure is for its own caller, and not for those behind it.
    const settled = turn.catch(() => undefined)
    this.last.set(key, settled)
    try {
      return await turn
    } finally {
      if (this.last.get(key) === settled) this.last.delete(key)
    }
  }
}
