import { maximumConnections } from '../googleConnections.js'
import { escapeHtml } from './html.js'
import { document, headers, say, type Word } from './pages.js'

const outcomes = {
  connected: ['google.connected.heading', 'google.connected.body'],
  denied: ['google.denied.heading', 'google.denied.body'],
  expired: ['google.expired.heading', 'google.expired.body'],
  failed: ['google.failed.heading', 'google.failed.body'],
  missing: ['google.missing.heading', 'google.missing.body'],
  notPaid: ['google.notPaid.heading', 'google.notPaid.body'],
  tooMany: ['google.tooMany.heading', 'google.tooMany.body'],
} as const satisfies Record<string, [Word, Word]>

export type GoogleOutcome = keyof typeof outcomes

/** Of one person, and of one moment. */
export const googleHeaders = { ...headers, 'Cache-Control': 'no-store' }

const page = (path: string, body: string) =>
  document({ body, isIndexed: false, path, title: 'google.title' })

/** Says whose account it is for before the person goes to Google, as anyone can send them the link. */
export function connectPage(path: string, account: string, consentUrl: string): string {
  const values = new Map([['account', `<strong>${escapeHtml(account)}</strong>`]])
  return page(
    path,
    [
      `<h1>${say('google.connect.heading')}</h1>`,
      `<p>${say('google.connect.whose', values)} ${say('google.connect.notYou')}</p>`,
      `<p>${say('google.connect.reads')}</p>`,
      `<p><a href="${escapeHtml(consentUrl)}">${say('google.connect.continue')}</a></p>`,
    ].join('\n'),
  )
}

export function outcomePage(path: string, outcome: GoogleOutcome): string {
  const [heading, body] = outcomes[outcome]
  const values = new Map([['connections', String(maximumConnections)]])
  return page(path, `<h1>${say(heading)}</h1>\n<p>${say(body, values)}</p>`)
}

// So that the server does not start with words it cannot fill in.
connectPage('/', '', '')
for (const outcome of Object.keys(outcomes)) outcomePage('/', outcome as GoogleOutcome)
