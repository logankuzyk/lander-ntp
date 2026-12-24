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
  'signIn.button': 'Sign in',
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

  // The note at the Settings button, shown once to someone signed in without a plan; 16rem maximum.
  'news.title': 'New: Lander Plus',
  'news.body':
    'A paid plan with your own photos as backgrounds, a Google Calendar widget, and room for more widgets and devices. Card details go to Stripe, never to Lander. Whether your account has a plan is stored with your account.',
  'news.action': 'See Lander Plus',

  // Beside the title of the Add menu, when nothing can be added.
  'limit.full': 'Your layout is full at {count} widgets. Remove one to add another.',
  'limit.lapsed':
    'Your plan ended, so adding stops at {freeWidgets} widgets. Remove some to add another.',

  // Your photos, in the Background section of the settings.
  'photos.title': 'Your photos',
  'photos.offer':
    'With Lander Plus you can add up to {photos} photos of your own as backgrounds. Only you can see them.',
  'photos.add': 'Add photos',
  'photos.count': '{count} of {photos}',
  'photos.kinds': 'JPEG, PNG, WebP or AVIF, up to {photoMegabytes} MB each. Only you can see them.',
  'photos.full': 'You have {photos} photos, which is the limit. Delete some to add more.',
  'photos.lapsed':
    'Adding photos needs Lander Plus. The photos you have are kept, and you can delete them.',
  'photos.loading': 'Loading your photos…',
  'photos.unread': 'Couldn’t load your photos. Check your connection and try again.',
  'photos.photo': 'Your photo {number} of {total}',
  'photos.delete': 'Delete your photo {number} of {total}',
  'photos.uploading': 'Adding {name} ({number} of {total})…',
  'photos.added': 'Photos added: {count}.',
  'photos.failed': 'Not added:',
  'photos.clear': 'Clear this list',
  'photos.deleted': 'Photo deleted.',
  'photos.undo': 'Undo',
  'photos.deleteFailed':
    'Couldn’t delete the photo, so it is still here. Check your connection and try again.',
  // Which photos cycle, in the settings, once there is an own photo.
  'photos.cycle': 'Cycle through',
  'photos.cycle.lander': 'Lander’s photos',
  'photos.cycle.own': 'My photos',
  'photos.cycle.both': 'Both',
  'photos.favouritesGone':
    'None of your favourites can be shown right now, so your own photos are cycled.',
  // The gallery's filter for them.
  'photos.mine': 'Mine',
  // In the details of an own photo.
  'photos.yours': 'Your photo',
  'photos.deleteThis': 'Delete',
  'photos.view': 'Choose what stays in view',
  'photos.view.how':
    'Click the part of the photo to keep in view, or move the point with the arrow keys.',
  'photos.view.point': 'Point to keep in view',
  'photos.view.at': '{x}% from the left, {y}% from the top',
  'photos.view.failed':
    'Couldn’t save that, so the photo is back where it was. Check your connection and try again.',
  // Why a photo was not added, after its file name.
  'photos.error.blocked': 'This account can’t add photos. Write to {supportEmail}.',
  'photos.error.broken': 'This file is damaged and can’t be read.',
  'photos.error.busy': 'The server is busy. Try again in a minute.',
  'photos.error.heic': 'HEIC photos can’t be added. Export it as JPEG and add that.',
  'photos.error.network': 'The connection was lost. Check it and add the photo again.',
  'photos.error.not-paid': 'Adding photos needs Lander Plus.',
  'photos.error.storage-full':
    'Lander has no room for more photos right now. Try again another day.',
  'photos.error.too-heavy':
    'This photo takes too much memory to process. Export a smaller JPEG and add that.',
  'photos.error.too-large': 'This file is larger than {photoMegabytes} MB.',
  'photos.error.too-many-photos': 'You already have {photos} photos. Delete some first.',
  'photos.error.too-many-pixels':
    'This photo has too many pixels. Export it at a smaller size and add that.',
  'photos.error.too-many-tries': 'Too many photos at once. Try again in an hour.',
  'photos.error.unavailable': 'Photos can’t be added right now. Try again later.',
  'photos.error.unsupported-format': 'This isn’t a JPEG, PNG, WebP or AVIF photo.',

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
  'delete.stored': 'It also deletes the photos you added and disconnects your Google calendars.',
  'delete.subscription': 'This also cancels your Lander Plus subscription. It is not a refund.',
  'delete.refused':
    'Your account was not deleted, because your subscription could not be cancelled. Try again later, or write to {supportEmail}.',
} as const satisfies Record<string, string>
