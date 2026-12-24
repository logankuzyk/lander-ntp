import type { Entitlement } from './entitlement'
import { CALENDAR_GRACE_DAYS, FREE, PAID } from './plans'

const DAY_MS = 24 * 60 * 60 * 1000

export type Capabilities = {
  /** `paused` keeps the connections until `revokeAt`, so paying again brings the events back. */
  calendar: { revokeAt: string | null; state: 'off' | 'on' | 'paused' }
  canUpload: boolean
  devices: number
  lapsed: boolean
  paid: boolean
  paymentFailed: boolean
  /** `fit`: as many as the page has room for. */
  widgets: { kind: 'count'; max: number } | { kind: 'fit' }
}

type Options = { calendarGraceDays?: number }

/**
 * What an Entitlement allows now. The one place that says what paying, a failed payment and a Lapse
 * mean, for the server and the extension alike.
 *
 * Paid goes by `state` alone, not by its dates: a device whose clock is wrong, or that has been
 * offline, never takes away what was paid for.
 */
export function capabilities(
  entitlement: Entitlement,
  now: Date,
  { calendarGraceDays = CALENDAR_GRACE_DAYS }: Options = {},
): Capabilities {
  const paymentFailed = entitlement.state === 'past_due'
  const paid = entitlement.state === 'active' || paymentFailed
  return {
    calendar: paid
      ? { revokeAt: null, state: 'on' }
      : calendarAfterLapse(entitlement, now, calendarGraceDays),
    canUpload: paid,
    devices: paid ? PAID.devices : FREE.devices,
    lapsed: entitlement.state === 'ended',
    paid,
    paymentFailed,
    widgets: paid ? { kind: 'fit' } : { kind: 'count', max: FREE.widgets },
  }
}

function calendarAfterLapse(
  { endedAt, state }: Entitlement,
  now: Date,
  graceDays: number,
): Capabilities['calendar'] {
  if (state !== 'ended' || endedAt === null) return { revokeAt: null, state: 'off' }
  const revokeAt = new Date(Date.parse(endedAt) + graceDays * DAY_MS)
  return { revokeAt: revokeAt.toISOString(), state: now < revokeAt ? 'paused' : 'off' }
}
