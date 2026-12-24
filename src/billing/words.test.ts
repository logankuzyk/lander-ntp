import { readFileSync } from 'node:fs'

import { billingWords } from './copy'
import { reviewed, words } from './words'

it('leaves suggestions for the owner and never types a price, day or limit in a sentence', () => {
  expect(reviewed).toBe(false)
  for (const words_ of Object.values(words)) {
    // Here it is no number that could change.
    const value = words_.replace(/Remove one|this one/, '')
    expect(value).not.toMatch(/[\d$€£]|\b(?:one|two|three|eight|ten|thirty|hundred)\b/i)
  }
  expect(words['benefit.widgets']).toBe('As many widgets as your page has room for')
  expect(billingWords('price')).toBe(
    'Lander Plus is US$3 a month or US$24 a year, plus applicable tax.',
  )
  expect(billingWords('refund')).toContain('within 30 days')
  expect(billingWords('benefit.devices')).toContain('10 devices in place of 3')
  expect(billingWords('benefit.photos')).toContain('100')
  for (const said of [
    /paid plan/,
    /Card details go to Stripe, never to Lander/,
    /stored with your/,
  ])
    expect(billingWords('news.body')).toMatch(said)
  expect(readFileSync('scripts/checkWords.mjs', 'utf8')).toContain("'src/billing/words.ts'")
})
