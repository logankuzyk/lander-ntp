const emailWindowMs = 60 * 60 * 1000
const dailyWindowMs = 24 * 60 * 60 * 1000
const emailSendLimit = 5
const dailySendLimit = 90

export class MailLimitError extends Error {
  override name = 'MailLimitError'
}

// How much mail the server sends: to one email address in an hour, and to everyone in a day.
export class MailLimits {
  private readonly dailySends = new Map<number, number>()
  private readonly emailSends = new Map<string, number[]>()

  constructor(private readonly clock: { now: () => Date }) {}

  allows(email: string): boolean {
    const now = this.clock.now().getTime()
    this.prune(now)
    return (
      (this.emailSends.get(email.toLowerCase())?.length ?? 0) < emailSendLimit &&
      (this.dailySends.get(this.day(now)) ?? 0) < dailySendLimit
    )
  }

  // Counts one email, or throws when it must not be sent.
  take(email: string): void {
    if (!this.allows(email)) throw new MailLimitError('Email limit reached')
    const address = email.toLowerCase()
    const now = this.clock.now().getTime()
    const day = this.day(now)
    this.emailSends.set(address, [...(this.emailSends.get(address) ?? []), now])
    this.dailySends.set(day, (this.dailySends.get(day) ?? 0) + 1)
  }

  private day(now: number): number {
    return Math.floor(now / dailyWindowMs)
  }

  private prune(now: number): void {
    for (const [address, sentAt] of this.emailSends) {
      const activeSends = sentAt.filter((time) => now - time < emailWindowMs)
      if (activeSends.length === 0) this.emailSends.delete(address)
      else this.emailSends.set(address, activeSends)
    }
    for (const day of this.dailySends.keys()) {
      if (day < this.day(now)) this.dailySends.delete(day)
    }
  }
}
