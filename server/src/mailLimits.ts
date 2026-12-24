import { AsyncLocalStorage } from 'node:async_hooks'

import { StatusError } from './errors.js'

const emailWindowMs = 60 * 60 * 1000
const dailyWindowMs = 24 * 60 * 60 * 1000
const emailSendLimit = 5
const dailySendLimit = 90

type Place = { address: string; at: number; state: 'given back' | 'held' | 'used' }

export class MailLimitError extends Error {
  override name = 'MailLimitError'
}

// How much mail the server sends: to one email address in an hour, and to everyone in a day.
export class MailLimits {
  private readonly dailySends = new Map<number, number>()
  private readonly emailSends = new Map<string, number[]>()
  private readonly heldPlace = new AsyncLocalStorage<Place>()

  constructor(private readonly clock: { now: () => Date }) {}

  // Runs `work` with a place kept for one email, so that requests at the same time cannot all count
  // on the last one. Answers false, without running it, when there is no place.
  async hold(email: string, work: () => Promise<unknown>): Promise<boolean> {
    const place = this.take(email)
    if (!place) return false
    try {
      await this.heldPlace.run(place, work)
    } finally {
      if (place.state === 'held') this.giveBack(place)
    }
    return true
  }

  // Every email goes through here: in the place its request holds, or in one of its own.
  async send(email: string, deliver: () => Promise<void>): Promise<void> {
    const held = this.heldPlace.getStore()
    const place =
      held?.state === 'held' && held.address === email.toLowerCase() ? held : this.take(email)
    if (!place) throw new MailLimitError('Email limit reached')
    place.state = 'used'
    try {
      await deliver()
    } catch (error) {
      // Only an answer says that nothing was sent. A dropped connection can come after the email.
      if (error instanceof StatusError) this.giveBack(place)
      throw error
    }
  }

  private day(time: number): number {
    return Math.floor(time / dailyWindowMs)
  }

  private giveBack(place: Place): void {
    place.state = 'given back'
    const sends = this.emailSends.get(place.address) ?? []
    const index = sends.indexOf(place.at)
    if (index >= 0) this.emailSends.set(place.address, sends.toSpliced(index, 1))
    const day = this.day(place.at)
    const dailySends = this.dailySends.get(day)
    if (dailySends) this.dailySends.set(day, dailySends - 1)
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

  private take(email: string): Place | undefined {
    const address = email.toLowerCase()
    const at = this.clock.now().getTime()
    this.prune(at)
    const sends = this.emailSends.get(address) ?? []
    const dailySends = this.dailySends.get(this.day(at)) ?? 0
    if (sends.length >= emailSendLimit || dailySends >= dailySendLimit) return undefined
    this.emailSends.set(address, [...sends, at])
    this.dailySends.set(this.day(at), dailySends + 1)
    return { address, at, state: 'held' }
  }
}
