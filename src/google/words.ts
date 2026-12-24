/* eslint-disable perfectionist/sort-objects -- in reading order */

/** Suggestions: only the owner marks these words reviewed. */
export const reviewed = false

/** What only Google Calendar says. The numbers are filled in by copy.ts. */
export const words = {
  // The Widget's Setup button, under its name.
  'setup.signIn': 'Sign in to Lander',
  'setup.upgrade': 'Needs Lander Plus. Upgrade',
  'setup.plan': 'Needs Lander Plus',
  'setup.plan.none': 'This account doesn’t have Lander Plus.',
  'setup.connect': 'Connect a Google account',
  'setup.reconnect': 'Reconnect your Google account',
  'setup.choose': 'Choose calendars',

  // In the Widget.
  failed: 'Can’t reach Google Calendar',
  loading: 'Loading your events',
  empty: 'Nothing in the next {days} days',
  tomorrow: 'Tomorrow',
  today: 'Today',
  allDay: 'All day',
  now: 'Now',
  busy: 'Busy',
  until: 'Until {time}',
  join: 'Join',
  // Read out for Join.
  'join.event': 'Join: {title}, {time}',
  reconnect: 'Reconnect {account}',

  // Its options.
  'options.calendars': 'Calendars',
  'options.atMost': 'Show at most',
  'options.showTitles': 'Show event titles',
  'options.showJoin': 'Show a Join button',
  'calendars.loading': 'Loading calendars…',
  'calendars.failed': 'Couldn’t load these calendars.',
  'calendars.retry': 'Try again',
  'calendars.gone': 'A calendar that is no longer there',
  'calendars.full': 'You can choose up to {calendars} calendars.',
  'accounts.unread': 'Couldn’t load your Google accounts.',
  'accounts.connect': 'Connect a Google account',
  'accounts.another': 'Connect another account',
  'accounts.reconnect': 'Reconnect',
  'accounts.reconnect.account': 'Reconnect {account}',
  'accounts.disconnect': 'Disconnect',
  'accounts.disconnect.account': 'Disconnect {account}',
  'accounts.full': 'You can connect up to {accounts} Google accounts.',
  'accounts.title': 'Google accounts',

  // Why connecting or disconnecting did not work.
  'error.network': 'Couldn’t connect. Check your connection and try again.',
  'error.not-paid': 'Google Calendar needs Lander Plus.',
  'error.signed-out': 'You’ve been signed out. Sign in to continue.',
  'error.too-many-tries': 'Too many tries. Wait a little while, then try again.',
  'error.unavailable': 'Google Calendar is not available now. Try again later.',

  // Under the Add menu, while Lander Plus is on offer.
  'add.upgrade': 'Get Google Calendar with Lander Plus',
} as const satisfies Record<string, string>
