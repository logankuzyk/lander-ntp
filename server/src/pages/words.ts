/* eslint-disable perfectionist/sort-objects -- in the order they are read */

/**
 * Whether the owner has reviewed every string below. Only they set it to true, and a string changed
 * after that sets it back: `npm run words:check` fails until then, and so does a release.
 */
export const reviewed = false

/**
 * Every word that the pages show. `pages.ts` says where each goes and fills in the names in braces:
 * the prices, days and limits of `src/billing/shared/plans.ts`, and links.
 */
export const words = {
  // On both pages about the plan, at the very top, until it is on sale.
  'notice.notOnSale': 'Lander Plus is not on sale yet.',

  // At the foot of every page. The label is read by screen readers only.
  'nav.label': 'Pages',
  'nav.pricing': 'Pricing',
  'nav.terms': 'Terms',
  'nav.privacy': 'Privacy policy',

  // The browser tab of the privacy policy, whose own words are in `PRIVACY.md`.
  'privacy.title': 'Lander privacy policy',

  // On the pricing page and in the terms.
  'plan.price': 'Lander Plus is {monthlyPrice} or {yearlyPrice}, plus applicable tax.',
  'plan.currency': 'The payment page shows the price in your local currency.',
  'plan.renews': 'It renews by itself, each month or each year, until you cancel.',
  'plan.noTrial': 'There is no free trial.',
  'seller.who':
    "Logan Kuzyk makes Lander. Link, which is Stripe's, sells Lander Plus and is the seller of record.",
  'seller.statement': 'LINK.COM* is the name on your card statement.',
  'seller.card': 'Your card details go to Stripe. Lander never receives them.',
  'refund.how':
    'For a full refund, write to {supportEmail} within {refundDays} days of the first payment of a plan.',
  'refund.answer': 'You get an answer within three business days.',
  'cancel.how':
    "You can cancel at any time from the account section of Lander's settings, which opens Stripe's page.",
  'cancel.until': 'The plan then lasts to the end of the period you have paid for.',

  // The pricing page.
  'pricing.title': 'Lander Plus pricing',
  'pricing.heading': 'Lander Plus',
  'pricing.intro': 'Lander Plus is the paid plan of Lander, the new tab page.',
  'pricing.adds.heading': 'What it adds',
  'pricing.adds.photos': 'Your own photos as backgrounds, up to {photos} of them',
  'pricing.adds.calendar': 'A Google Calendar widget with a join button',
  'pricing.adds.widgets': 'As many widgets as your page has room for',
  'pricing.adds.devices': 'You can also use {paidDevices} devices in place of {freeDevices}.',
  'pricing.free.heading': 'What stays free',
  'pricing.free.body':
    'Everything that is free stays free, with up to {freeWidgets} widgets on your page.',
  'pricing.pay.heading': 'Paying',
  'pricing.refund.heading': 'Refunds and cancelling',
  'pricing.terms': 'The {termsLink} say more.',
  'pricing.terms.link': 'terms',

  // The terms.
  'terms.title': 'Lander Plus terms',
  'terms.heading': 'Terms of Lander Plus',
  'terms.plan.heading': 'The plan',
  'terms.plan.adds': 'What it adds to Lander is on the {pricingLink}.',
  'terms.plan.adds.link': 'pricing page',
  'terms.seller.heading': 'Who sells it',
  'terms.seller.stores': 'Google, Microsoft and Mozilla are not the seller.',
  'terms.payment.heading': 'Payments that fail',
  'terms.payment.retries':
    'A payment that fails is tried again for about two weeks. The plan stays on meanwhile. If no payment goes through, the plan ends.',
  'terms.refund.heading': 'Refunds',
  'terms.refund.ends': 'A full refund ends the plan at once.',
  'terms.cancel.heading': 'Cancelling',
  'terms.end.heading': 'When a plan ends',
  'terms.end.kept':
    'Nothing you made is taken away: your photos keep showing and your widgets stay. You cannot add photos, or widgets beyond the free {freeWidgets}.',
  'terms.end.devices': 'Your devices stay signed in.',
  'terms.end.calendar':
    'Your Google Calendar connection pauses, and is kept for {calendarDays} days.',
  'terms.delete.heading': 'Deleting your account',
  'terms.delete.body': 'Deleting your account cancels the plan. It is not a refund.',
  'terms.photos.heading': 'Your photos',
  'terms.photos.private': 'Only you see the photos you upload.',
  'terms.photos.not':
    'Do not upload anything that is unlawful, or that you have no right to. Such photos may be removed, and the account may be closed.',
  'terms.photos.report': 'Send reports to {supportEmail}.',
  'terms.photos.opened':
    'Your photos are opened only to handle a report, or when the law requires it.',
  'terms.privacy.heading': 'Privacy',
  'terms.privacy.body':
    'Read the {policyLink}. For questions about privacy, write to {privacyEmail}.',
  'terms.privacy.link': 'privacy policy',

  // Where Stripe's pages lead back to, whether the person paid, cancelled or only looked.
  'thanks.title': 'Back to Lander',
  'thanks.heading': 'You can go back to your new tab',
  'thanks.body': 'If anything about your plan has changed, your new tab updates by itself.',

  // Before Google's own page, in a tab that the Calendar widget opens. {account} is the address the
  // person signed in to Lander with.
  'google.title': 'Google Calendar',
  'google.connect.heading': 'Connect Google Calendar',
  'google.connect.whose': 'Your calendars will show in the Lander account of {account}.',
  'google.connect.notYou':
    'If that is not you, close this page: someone else would see your calendars.',
  'google.connect.reads':
    'Lander can only read. It cannot change your calendars, and your events do not pass through its server.',
  'google.connect.continue': 'Continue to Google',

  // What came of it, when Google leads back.
  'google.connected.heading': 'Google Calendar is connected',
  'google.connected.body': 'Go back to your new tab. Your events show there by themselves.',
  'google.denied.heading': 'Not connected',
  'google.denied.body': 'You did not agree at Google, so nothing was connected.',
  'google.missing.heading': 'Lander needs both permissions',
  'google.missing.body':
    'Tick both boxes on the page of Google: one is for the list of your calendars, the other for their events. Start again from your new tab.',
  'google.tooMany.heading': 'Not connected',
  'google.tooMany.body':
    'You can connect {connections} Google accounts. Disconnect one in Lander first.',
  'google.notPaid.heading': 'Not connected',
  'google.notPaid.body': 'Google Calendar is a part of Lander Plus.',
  'google.expired.heading': 'This page has expired',
  'google.expired.body': 'Start again from your new tab.',
  'google.failed.heading': 'Not connected',
  'google.failed.body': 'Google did not answer as it should. Try again in a few minutes.',
} as const satisfies Record<string, string>
