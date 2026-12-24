import * as v from 'valibot'

import { PLAN_IDS } from './plans'

const TimeSchema = v.nullable(v.pipe(v.string(), v.isoTimestamp()))

const EntitlementSchema = v.object({
  /** Set when the plan will not renew. It is still paid for until the server says it has ended. */
  cancelsAt: TimeSchema,
  /** When the Lapse began. */
  endedAt: TimeSchema,
  /** The end of the period paid for. */
  periodEnd: TimeSchema,
  plan: v.nullable(v.picklist([...PLAN_IDS, 'complimentary'])),
  /** `none` has never paid; `ended` has lapsed. */
  state: v.picklist(['none', 'active', 'past_due', 'ended']),
  v: v.literal(1),
})

/** What the server says an account has paid for. */
export type Entitlement = v.InferOutput<typeof EntitlementSchema>

export const NO_ENTITLEMENT: Entitlement = Object.freeze({
  cancelsAt: null,
  endedAt: null,
  periodEnd: null,
  plan: null,
  state: 'none',
  v: 1,
})

/** Whether this is an Entitlement this version understands. */
export const isEntitlement = (value: unknown): value is Entitlement =>
  v.is(EntitlementSchema, value)

/** An Entitlement this version cannot read, a newer one included, allows what a free account has. */
export const parseEntitlement = (value: unknown): Entitlement => {
  const parsed = v.safeParse(EntitlementSchema, value)
  return parsed.success ? parsed.output : NO_ENTITLEMENT
}
