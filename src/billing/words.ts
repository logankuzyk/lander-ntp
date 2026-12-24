/* eslint-disable perfectionist/sort-objects -- in reading order */

/** Suggestions: only the owner marks these words reviewed. */
export const reviewed = false

/** Prices, days and limits are filled from shared/plans.ts by copy.ts. */
export const words = {
  upgrade: 'Upgrade',
  title: 'Lander Plus',
  intro: 'Lander Plus is the paid plan of Lander, the new tab page.',
  price: 'Lander Plus is {monthlyPrice} or {yearlyPrice}, plus applicable tax.',
  'benefit.photos': 'Your own photos as backgrounds, up to {photos} of them',
  'benefit.calendar': 'A Google Calendar widget with a join button',
  'benefit.widgets': 'As many widgets as your page has room for',
  'benefit.devices': 'You can also use {paidDevices} devices in place of {freeDevices}.',
  signIn: 'Sign in first. The plan belongs to your Lander account.',
  checking: 'Checking your plan…',
  retry: 'Try again',
  choose: 'Choose a plan',
  yearly: '{yearlyPrice}',
  monthly: '{monthlyPrice}',
  tax: 'Plus applicable tax.',
  renews: 'It renews by itself, each month or each year, until you cancel.',
  seller:
    "Logan Kuzyk makes Lander. Link, which is Stripe's, sells Lander Plus and is the seller of record.",
  refund:
    'For a full refund, write to {supportEmail} within {refundDays} days of the first payment of a plan.',
  terms: 'Terms',
  pricing: 'Pricing',
  continue: 'Continue to Stripe',
  waiting: 'Stripe’s page is open in another tab.',
  check: "I've paid, check again",
  unchanged: 'Your plan has not changed yet. You can check again.',
  back: 'Choose again',
  done: 'Lander Plus is ready. You can now use:',
  'error.selling-off': 'Lander Plus is not on sale now.',
  'error.already-subscribed': 'This account already has Lander Plus.',
  manage: 'Manage',
  'error.pending-device': 'Sign out a device before continuing.',
  'error.signed-out': 'You’ve been signed out. Sign in to continue.',
  'error.too-many-tries': 'Too many tries. Wait a little while, then try again.',
  'error.unavailable': 'Couldn’t open the payment page. Try again.',
  'error.no-billing-profile': 'There is no billing profile for this account.',
  'error.network': 'Couldn’t connect. Check your connection and try again.',
  close: 'Close',

  // Beside the title of the Add menu, when nothing can be added.
  'limit.full': 'Your layout is full at {count} widgets. Remove one to add another.',
  'limit.lapsed':
    'Your plan ended, so adding stops at {freeWidgets} widgets. Remove some to add another.',

  // In the Account section. {date} is in the person's own language.
  'plan.free': 'Free',
  'plan.monthly': 'Lander Plus, paid monthly',
  'plan.yearly': 'Lander Plus, paid yearly',
  'plan.complimentary': 'Lander Plus, free of charge',
  'plan.renews': 'Renews on {date}.',
  'plan.cancels': 'Paid until {date}. It does not renew.',
  'plan.failed':
    'Your last payment failed. Lander Plus stays on while Stripe tries again. To update your card, use Manage subscription.',
  'plan.ended': 'Your plan ended on {date}.',
  'plan.kept':
    'Everything you made is kept. You cannot add photos, or widgets beyond the free {freeWidgets}.',
  'plan.manage': 'Manage subscription',
  'plan.check': 'Check again',
  'plan.unchanged': 'Your plan has not changed.',
  'device.limit': 'Up to {count} devices',
  'device.remove': 'Sign out {count} devices so this one can sync',
  'delete.subscription': 'This also cancels your Lander Plus subscription. It is not a refund.',
  'delete.refused':
    'Your account was not deleted, because your subscription could not be cancelled. Try again later, or write to {supportEmail}.',
} as const satisfies Record<string, string>
