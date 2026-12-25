import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../app.js'
import type { BillingConfig } from '../config.js'

const PATHS = ['/pricing', '/terms', '/thanks', '/privacy']
const databases: DatabaseSync[] = []

const billing = (sellingEnabled: boolean): BillingConfig => ({
  checkoutTaxMode: 'managed_payments',
  fakeStripe: false,
  sellingEnabled,
  stripeMode: 'test',
})

/** The server's app, by whichever `createApp` was loaded, so that a test can change the modules. */
async function makeApp({ create = createApp, isSelling = false, noBilling = false } = {}) {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  return create({
    clock: { now: () => new Date('2027-01-01T00:00:00.000Z') },
    config: {
      authSecret: 'a'.repeat(32),
      ...(noBilling ? {} : { billing: billing(isSelling) }),
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'https://lander.example.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: [],
    },
    db,
    getClientAddress: () => '198.51.100.1',
    mailer: { send: async () => undefined },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
  })
}

type Options = { isSelling?: boolean; noBilling?: boolean }

async function read(path: string, options?: Options) {
  return (await (await makeApp(options)).request(path)).text()
}

/** Reads a page from an app loaded anew, with the modules mocked since. */
async function readAnew(path: string, options?: Options) {
  vi.resetModules()
  const { createApp: create } = await import('../app.js')
  return (await (await makeApp({ create, ...options })).request(path)).text()
}

async function readWords() {
  return (await vi.importActual<typeof import('./words.js')>('./words.js')).words
}

/** Mocks the words, each changed by `change`. */
async function changeWords(change: (words: string, key: string) => string) {
  const words = Object.fromEntries(
    Object.entries(await readWords()).map(([key, text]) => [key, change(text, key)]),
  )
  vi.doMock('./words.js', () => ({ reviewed: false, words }))
}

const styleOf = (html: string) => html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? ''
const textOf = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

afterEach(() => {
  for (const db of databases.splice(0)) db.close()
  vi.doUnmock('./policy.js')
  vi.doUnmock('./words.js')
  vi.doUnmock('@/billing/shared/plans.js')
  vi.resetModules()
  vi.restoreAllMocks()
})

describe.each(PATHS)('%s', (path) => {
  it('is a whole page for anyone, signed in or not', async () => {
    const response = await (await makeApp()).request(path)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=UTF-8')
    const html = await response.text()
    expect(html).toMatch(/^<!doctype html>\n<html lang="en">/)
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    for (const tag of ['title', 'main', 'h1', 'footer', 'nav', 'style']) {
      expect(html.match(new RegExp(`<${tag}[ >]`, 'g')), tag).toHaveLength(1)
      expect(html.match(new RegExp(`</${tag}>`, 'g')), tag).toHaveLength(1)
    }
    expect(html).toMatch(/<title>[^<]+<\/title>/)
    // No heading is deeper than the sections under the page's own. The policy has one level more.
    expect(html).not.toMatch(path === '/privacy' ? /<h[4-6]/ : /<h[3-6]/)
  })

  it('has headers that let it do nothing but show', async () => {
    const response = await (await makeApp()).request(path)
    const hash = createHash('sha256')
      .update(styleOf(await response.text()))
      .digest('base64')
    expect(response.headers.get('content-security-policy')?.split('; ')).toEqual([
      "default-src 'none'",
      `style-src 'sha256-${hash}'`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ])
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cache-control')).toBe('public, max-age=300')
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('has no CORS, whatever the method, and can only be read', async () => {
    const app = await makeApp()
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'POST']) {
      const response = await app.request(path, {
        headers: { 'access-control-request-method': 'GET', origin: 'https://example.com' },
        method,
      })
      expect(response.status, method).toBe(['GET', 'HEAD'].includes(method) ? 200 : 404)
      const names = [...response.headers.keys()]
      expect(names.filter((name) => name.startsWith('access-control-'))).toEqual([])
    }
  })

  it('loads nothing', async () => {
    const html = await read(path)
    expect(html).not.toMatch(/<(audio|base|embed|form|iframe|img|link|object|script|svg|video)\b/i)
    expect(html).not.toMatch(/\s(action|on\w+|src|srcset|style)=/i)
    expect(styleOf(html)).not.toMatch(/@import|@font-face|url\(/i)
  })

  it.skipIf(path === '/privacy')('has only links that are known', async () => {
    const app = await makeApp()
    const links = [...(await read(path)).matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? '')
    expect(links.length).toBeGreaterThan(0)
    // The policy's address is the one the extension links to.
    const extension = readFileSync(new URL('../../../src/account/copy.ts', import.meta.url), 'utf8')
    expect(extension).toContain("POLICY_URL = 'https://lander.logankuzyk.com/privacy'")
    for (const link of links) {
      if (link.startsWith('/')) expect((await app.request(link)).status, link).toBe(200)
      else {
        expect(['mailto:privacy@logankuzyk.com', 'mailto:support@logankuzyk.com']).toContain(link)
      }
    }
  })
})

describe('/privacy', () => {
  const markdown = readFileSync(new URL('../../../PRIVACY.md', import.meta.url), 'utf8')

  it('has every word of PRIVACY.md, and none of its marks', async () => {
    const html = await read('/privacy')
    const unmarked = markdown
      .replace(/\[([^\][]+)\]\([^)]+\)/g, '$1')
      .replace(/^#+ |^- |^_|_$|\*\*|`/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
    const main = html.match(/<main>([^]*)<\/main>/)![1]!
    const shown = main
      .replace(/<\/(p|li|h\d)>/g, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
    expect(shown).toBe(unmarked)
    expect(shown).not.toMatch(/\*\*|`|\]\(/)
  })

  it('has every link of PRIVACY.md, and those within it lead to a heading', async () => {
    const html = await read('/privacy')
    const main = html.match(/<main>([^]*)<\/main>/)![1]!
    const links = [...main.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!)
    const written = [...markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]!)
    expect(links).toEqual(written)
    for (const link of links) {
      expect(link).toMatch(/^(https:\/\/|mailto:|#)/)
      if (link.startsWith('#')) expect(main, link).toContain(`id="${link.slice(1)}"`)
    }
  })

  it('can always be found, and leads to Lander Plus only once it is on sale', async () => {
    for (const isSelling of [false, true]) {
      const html = await read('/privacy', { isSelling })
      expect(html).not.toContain('noindex')
      expect(html.includes('href="/pricing"')).toBe(isSelling)
      expect(html).toContain('<a href="/privacy" aria-current="page">')
    }
  })
})

describe('the switch', () => {
  const noindex = '<meta name="robots" content="noindex">'

  it.each([
    ['/pricing', true, false],
    ['/terms', true, false],
    ['/thanks', false, true],
  ] as const)('rules %s', async (path, saysSo, staysOut) => {
    const notOnSale = (await readWords())['notice.notOnSale']
    const off = await read(path)
    expect(off.includes(notOnSale)).toBe(saysSo)
    expect(off).toContain(noindex)
    if (saysSo) expect(off.indexOf(notOnSale)).toBeLessThan(off.indexOf('<h1'))

    const on = await read(path, { isSelling: true })
    expect(on).not.toContain(notOnSale)
    expect(on.includes(noindex)).toBe(staysOut)
  })

  it('is off for a server that has nothing to sell with', async () => {
    const html = await read('/pricing', { noBilling: true })
    expect(html).toContain((await readWords())['notice.notOnSale'])
    expect(html).toContain(noindex)
  })
})

describe('/thanks', () => {
  it('takes nothing from the address', async () => {
    const plain = await read('/thanks')
    expect(await read('/thanks?session_id=cs_1&email=person@example.com')).toBe(plain)
  })
})

describe('the plans', () => {
  it('sets every price, period and limit on the pages', async () => {
    const pages = async () => {
      const [pricing, terms] = [await readAnew('/pricing'), await readAnew('/terms')]
      return { pricing: textOf(pricing), terms: textOf(terms) }
    }
    const before = await pages()
    vi.doMock('@/billing/shared/plans.js', async (original) => ({
      ...(await original<typeof import('@/billing/shared/plans.js')>()),
      CALENDAR_GRACE_DAYS: 7001,
      FREE: { devices: 7002, widgets: 7003 },
      PAID: { devices: 7004, photos: 7005 },
      PLANS: { monthly: { price: 'US$7006 a month' }, yearly: { price: 'US$7007 a year' } },
      REFUND_DAYS: 7008,
    }))
    const after = await pages()

    const onPricing = [
      'US$7006 a month',
      'US$7007 a year',
      '7002',
      '7003',
      '7004',
      '7005',
      '7008 days',
    ]
    for (const value of onPricing) expect(after.pricing).toContain(value)
    const inTerms = ['US$7006 a month', 'US$7007 a year', '7001 days', '7008 days']
    for (const value of inTerms) expect(after.terms).toContain(value)
    for (const value of ['US$3 a month', 'US$24 a year', '30 days']) {
      expect(before.pricing + before.terms).toContain(value)
      expect(after.pricing + after.terms).not.toContain(value)
    }
  })

  it('says how many Widgets in the words that were decided', async () => {
    expect(await read('/pricing')).toContain('<li>As many widgets as your page has room for</li>')
  })
})

describe('the words', () => {
  it('has no number typed in it', async () => {
    for (const [key, text] of Object.entries(await readWords())) expect(text, key).not.toMatch(/\d/)
  })

  it('has every string on a page, and no page has any other', async () => {
    // It has words of its own.
    vi.doMock('./policy.js', () => ({ policy: '' }))
    // The braces are the values, which come from the plans.
    await changeWords((text, key) => `⟦${key}⟧${(text.match(/\{\w+\}/g) ?? []).join('')}`)
    const values = [
      'US$3 a month',
      'US$24 a year',
      '100',
      '30',
      '10',
      '8',
      '5',
      '3',
      'person@example.com',
      'support@logankuzyk.com',
      'privacy@logankuzyk.com',
    ]
    const seen = new Set<string>()
    const { connectPage, outcomePage } = await import('./googlePages.js')
    const outcomes = [
      'connected',
      'denied',
      'expired',
      'failed',
      'missing',
      'notPaid',
      'tooMany',
    ] as const
    const pages = [
      ['connect', connectPage('/', 'person@example.com', 'https://example.com')],
      ...outcomes.map((outcome) => [outcome, outcomePage('/', outcome)]),
    ] as [string, string][]
    for (const path of PATHS) {
      for (const isSelling of [false, true]) {
        pages.push([path, await readAnew(path, { isSelling })])
      }
    }
    for (const [path, html] of pages) {
      {
        const labels = [...html.matchAll(/\s(?:alt|aria-label|title)="([^"]*)"/g)]
        let rest = [textOf(html), ...labels.map((match) => match[1])].join(' ')
        for (const [, key] of rest.matchAll(/⟦([^⟧]+)⟧/g)) seen.add(key ?? '')
        rest = rest.replace(/⟦[^⟧]+⟧/g, ' ')
        for (const value of values) rest = rest.replaceAll(value, ' ')
        expect(rest.trim(), path).toBe('')
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(await readWords()).sort())
  })

  it('is shown as text, never as HTML', async () => {
    await changeWords((text) => `<b title="x">&'${text}`)
    for (const path of PATHS) {
      const html = await readAnew(path)
      expect(html).not.toContain('<b ')
      expect(html).toContain('&lt;b title=&quot;x&quot;&gt;&amp;&#39;')
    }
  })

  it('stops the server from starting with a value it does not know', async () => {
    await changeWords((text) => `${text} {discount}`)
    await expect(readAnew('/pricing')).rejects.toThrow('{discount}')
  })
})
