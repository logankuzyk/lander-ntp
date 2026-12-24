const windowMs = 60 * 60 * 1000

/** So many times in any hour for each account. It is in memory, so a restart clears it. */
export class HourlyLimit {
  private readonly takenAt = new Map<string, number[]>()

  constructor(private readonly limit: number) {}

  /** Counts a try before it is made, a failed one too, so that many at once cannot pass the limit. */
  take(accountId: string, now: number): boolean {
    for (const [id, times] of this.takenAt) {
      const recent = times.filter((time) => now - time < windowMs)
      if (recent.length === 0) this.takenAt.delete(id)
      else this.takenAt.set(id, recent)
    }
    const times = this.takenAt.get(accountId) ?? []
    if (times.length >= this.limit) return false
    this.takenAt.set(accountId, [...times, now])
    return true
  }
}
