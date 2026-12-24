/** The plans of Lander Plus. The prices are the owner's: Stripe holds what is charged. */
export const PLANS = {
  monthly: { price: 'US$3 a month' },
  yearly: { price: 'US$24 a year' },
} as const

export type PlanId = keyof typeof PLANS

export const PLAN_IDS = ['monthly', 'yearly'] as const satisfies readonly PlanId[]

/** How long after the first payment of a plan a full refund is given on request. */
export const REFUND_DAYS = 30

/** How long a Lapse keeps the Google Calendar connections before they are revoked. */
export const CALENDAR_GRACE_DAYS = 30

export const FREE = { devices: 3, widgets: 8 } as const
export const PAID = { devices: 10, photos: 100 } as const

/** The most one own photo may be when it is uploaded. */
export const PHOTO_MAX_BYTES = 25 * 1024 * 1024
