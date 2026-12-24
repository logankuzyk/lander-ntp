// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { WIDGET_LIMIT } from '../../layout/limit'
import { capabilities } from './capabilities'
import { type Entitlement, isEntitlement, NO_ENTITLEMENT, parseEntitlement } from './entitlement'
import { CALENDAR_GRACE_DAYS, FREE, PAID, PLAN_IDS, PLANS, REFUND_DAYS } from './plans'

const NOW = new Date('2027-03-31T12:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString()

const make = (over: Partial<Entitlement>): Entitlement => ({
  ...NO_ENTITLEMENT,
  periodEnd: daysAgo(-10),
  plan: 'yearly',
  state: 'active',
  ...over,
})

const FREE_LIMITS = { canUpload: false, devices: 3, widgets: { kind: 'count', max: 8 } }
const PAID_LIMITS = { canUpload: true, devices: 10, widgets: { kind: 'fit' } }
const CALENDAR_ON = { revokeAt: null, state: 'on' }

describe('the plans', () => {
  it('states the prices and periods the owner decided', () => {
    expect(PLANS).toEqual({
      monthly: { price: 'US$3 a month' },
      yearly: { price: 'US$24 a year' },
    })
    expect([...PLAN_IDS].sort()).toEqual(Object.keys(PLANS).sort())
    expect(REFUND_DAYS).toBe(30)
    expect(CALENDAR_GRACE_DAYS).toBe(30)
    expect(PAID.photos).toBe(100)
  })

  it('allows a free account as many Widgets as the page does', () => {
    expect(FREE.widgets).toBe(WIDGET_LIMIT)
  })
})

describe('capabilities', () => {
  it('gives an account that never paid the free limits', () => {
    expect(capabilities(NO_ENTITLEMENT, NOW)).toEqual({
      ...FREE_LIMITS,
      calendar: { revokeAt: null, state: 'off' },
      lapsed: false,
      paid: false,
      paymentFailed: false,
    })
  })

  it.each([
    ['active', make({}), false],
    ['complimentary', make({ periodEnd: null, plan: 'complimentary' }), false],
    ['cancelling', make({ cancelsAt: daysAgo(-10) }), false],
    ['cancelling, and past its date by this clock', make({ cancelsAt: daysAgo(1) }), false],
    ['past due', make({ periodEnd: daysAgo(3), state: 'past_due' }), true],
  ])('gives everything to a plan that is %s', (_name, entitlement, paymentFailed) => {
    expect(capabilities(entitlement, NOW)).toEqual({
      ...PAID_LIMITS,
      calendar: CALENDAR_ON,
      lapsed: false,
      paid: true,
      paymentFailed,
    })
  })

  it.each([
    [1, 'paused'],
    [29, 'paused'],
    [30, 'off'],
    [31, 'off'],
  ])('%i days after a Lapse began, has free limits and Calendar %s', (days, state) => {
    expect(capabilities(make({ endedAt: daysAgo(days), state: 'ended' }), NOW)).toEqual({
      ...FREE_LIMITS,
      calendar: { revokeAt: daysAgo(days - 30), state },
      lapsed: true,
      paid: false,
      paymentFailed: false,
    })
  })

  it('takes a shorter Calendar grace', () => {
    const lapsed = make({ endedAt: daysAgo(2), state: 'ended' })
    expect(capabilities(lapsed, NOW, { calendarGraceDays: 1 }).calendar).toEqual({
      revokeAt: daysAgo(1),
      state: 'off',
    })
  })

  it('has no Calendar when the Lapse has no date', () => {
    expect(capabilities(make({ state: 'ended' }), NOW).calendar).toEqual({
      revokeAt: null,
      state: 'off',
    })
  })
})

describe('parseEntitlement', () => {
  it('reads what the server sends, without fields added later', () => {
    const entitlement = make({ cancelsAt: daysAgo(-10) })
    expect(parseEntitlement({ ...entitlement, later: true })).toEqual(entitlement)
    expect(isEntitlement(entitlement)).toBe(true)
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'active'],
    ['a newer version', { ...make({}), v: 2 }],
    ['no version', { ...make({}), v: undefined }],
    ['an unknown state', { ...make({}), state: 'trialing' }],
    ['an unknown plan', { ...make({}), plan: 'lifetime' }],
    ['a date that is not one', { ...make({}), periodEnd: 'soon' }],
    ['a missing date', { ...make({}), endedAt: undefined }],
  ])('treats %s as no Entitlement', (_name, value) => {
    expect(isEntitlement(value)).toBe(false)
    expect(parseEntitlement(value)).toEqual(NO_ENTITLEMENT)
  })
})

it('runs with no DOM', () => {
  expect(typeof document).toBe('undefined')
})
