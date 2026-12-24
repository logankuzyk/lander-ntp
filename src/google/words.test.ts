import { readFileSync } from 'node:fs'

import { googleWords } from './copy'
import { reviewed, words } from './words'

it('leaves suggestions for the owner and never types a number in a sentence', () => {
  expect(reviewed).toBe(false)
  for (const value of Object.values(words)) expect(value).not.toMatch(/\d/)
  expect(googleWords('empty')).toBe('Nothing in the next 7 days')
  expect(googleWords('accounts.full')).toBe('You can connect up to 5 Google accounts.')
  expect(googleWords('calendars.full')).toBe('You can choose up to 20 calendars.')
  expect(googleWords('reconnect', { account: 'a@example.com' })).toBe('Reconnect a@example.com')
  expect(readFileSync('scripts/checkWords.mjs', 'utf8')).toContain("'src/google/words.ts'")
})
