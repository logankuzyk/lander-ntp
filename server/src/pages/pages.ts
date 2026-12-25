import type { Env, Hono } from 'hono'
import { createHash } from 'node:crypto'

import { CALENDAR_GRACE_DAYS, FREE, PAID, PLANS, REFUND_DAYS } from '@/billing/shared/plans.js'

import { escapeHtml } from './html.js'
import { policy } from './policy.js'
import { style } from './style.js'
import { words } from './words.js'

export type Word = keyof typeof words
type Page = {
  body: string
  isIndexed: boolean
  /** Whether it leads to the pages about Lander Plus, at its foot. */
  leadsToPlus?: boolean
  path: string
  title: Word
}

/** The extension and the stores link to it, by its whole address. */
const policyPath = '/privacy'

const link = (href: string, label: string) =>
  `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
const mailLink = (address: string) => link(`mailto:${address}`, address)

/** What the names in braces stand for, as HTML. */
const values = new Map<string, string>([
  ['calendarDays', escapeHtml(String(CALENDAR_GRACE_DAYS))],
  ['freeDevices', escapeHtml(String(FREE.devices))],
  ['freeWidgets', escapeHtml(String(FREE.widgets))],
  ['monthlyPrice', escapeHtml(PLANS.monthly.price)],
  ['paidDevices', escapeHtml(String(PAID.devices))],
  ['photos', escapeHtml(String(PAID.photos))],
  ['policyLink', link(policyPath, words['terms.privacy.link'])],
  ['pricingLink', link('/pricing', words['terms.plan.adds.link'])],
  ['privacyEmail', mailLink('privacy@logankuzyk.com')],
  ['refundDays', escapeHtml(String(REFUND_DAYS))],
  ['supportEmail', mailLink('support@logankuzyk.com')],
  ['termsLink', link('/terms', words['pricing.terms.link'])],
  ['yearlyPrice', escapeHtml(PLANS.yearly.price)],
])

/** A string as HTML. It throws for a name it does not know, so that the server does not start. */
export const say = (key: Word, more?: Map<string, string>) =>
  escapeHtml(words[key]).replace(/\{(\w+)\}/g, (name, value: string) => {
    const html = values.get(value) ?? more?.get(value)
    if (html === undefined) throw new Error(`The words of ${key} have an unknown value, ${name}`)
    return html
  })

const paragraph = (...keys: Word[]) => `<p>${keys.map((key) => say(key)).join(' ')}</p>`
const heading = (key: Word) => `<h2>${say(key)}</h2>`
const list = (...keys: Word[]) => `<ul>${keys.map((key) => `<li>${say(key)}</li>`).join('')}</ul>`

/** The pages, by path. Building them reads the plans and the words, so it is done once, at start. */
function buildPages(isSelling: boolean): Map<string, string> {
  const notice = isSelling ? '' : `<p class="notice">${say('notice.notOnSale')}</p>`
  const pages: Page[] = [
    {
      body: [
        notice,
        `<h1>${say('pricing.heading')}</h1>`,
        paragraph('pricing.intro'),
        paragraph('plan.price', 'plan.renews', 'plan.currency'),
        heading('pricing.adds.heading'),
        list('pricing.adds.photos', 'pricing.adds.calendar', 'pricing.adds.widgets'),
        `<p class="quiet">${say('pricing.adds.devices')}</p>`,
        heading('pricing.free.heading'),
        paragraph('pricing.free.body'),
        heading('pricing.pay.heading'),
        paragraph('seller.who', 'seller.statement'),
        paragraph('seller.card'),
        paragraph('plan.noTrial'),
        heading('pricing.refund.heading'),
        paragraph('refund.how', 'refund.answer'),
        paragraph('cancel.how', 'cancel.until'),
        paragraph('pricing.terms'),
      ].join('\n'),
      isIndexed: isSelling,
      path: '/pricing',
      title: 'pricing.title',
    },
    {
      body: [
        notice,
        `<h1>${say('terms.heading')}</h1>`,
        heading('terms.plan.heading'),
        paragraph('plan.price', 'plan.renews', 'plan.currency', 'plan.noTrial'),
        paragraph('terms.plan.adds'),
        heading('terms.seller.heading'),
        paragraph('seller.who', 'terms.seller.stores'),
        paragraph('seller.statement', 'seller.card'),
        heading('terms.payment.heading'),
        paragraph('terms.payment.retries'),
        heading('terms.refund.heading'),
        paragraph('refund.how', 'refund.answer'),
        paragraph('terms.refund.ends'),
        heading('terms.cancel.heading'),
        paragraph('cancel.how', 'cancel.until'),
        heading('terms.end.heading'),
        paragraph('terms.end.kept', 'terms.end.devices'),
        paragraph('terms.end.calendar'),
        heading('terms.delete.heading'),
        paragraph('terms.delete.body'),
        heading('terms.photos.heading'),
        paragraph('terms.photos.private', 'terms.photos.opened'),
        paragraph('terms.photos.not', 'terms.photos.report'),
        heading('terms.privacy.heading'),
        paragraph('terms.privacy.body'),
      ].join('\n'),
      isIndexed: isSelling,
      path: '/terms',
      title: 'terms.title',
    },
    {
      body: `<h1>${say('thanks.heading')}</h1>\n${paragraph('thanks.body')}`,
      isIndexed: false,
      path: '/thanks',
      title: 'thanks.title',
    },
    {
      body: policy,
      isIndexed: true,
      // Whoever reads it before the sale is not told of it.
      leadsToPlus: isSelling,
      path: policyPath,
      title: 'privacy.title',
    },
  ]
  return new Map(pages.map((page) => [page.path, document(page)]))
}

export function document({ body, isIndexed, leadsToPlus = true, path, title }: Page): string {
  const plusLinks = [
    ['/pricing', 'nav.pricing'],
    ['/terms', 'nav.terms'],
  ] as const
  const links = [...(leadsToPlus ? plusLinks : []), [policyPath, 'nav.privacy']] as const
  const items = links.map(([href, key]) => {
    const current = href === path ? ' aria-current="page"' : ''
    return `<li><a href="${escapeHtml(href)}"${current}>${say(key)}</a></li>`
  })
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${isIndexed ? '' : '<meta name="robots" content="noindex">\n'}<title>${say(title)}</title>
<style>${style}</style>
</head>
<body>
<main>
${body.trim()}
</main>
<footer>
<nav aria-label="${say('nav.label')}">
<ul>
${items.join('\n')}
</ul>
</nav>
</footer>
</body>
</html>
`
}

export const headers = {
  'Cache-Control': 'public, max-age=300',
  'Content-Security-Policy': [
    "default-src 'none'",
    `style-src 'sha256-${createHash('sha256').update(style).digest('base64')}'`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

/** Serves the pages that anyone may read. They hold nothing of the person, and load nothing. */
export function servePages<E extends Env>(app: Hono<E>, isSelling: boolean) {
  for (const [path, html] of buildPages(isSelling)) {
    app.get(path, (context) => context.html(html, 200, headers))
    app.all(path, (context) => context.json({ error: 'not_found' }, 404))
  }
}
