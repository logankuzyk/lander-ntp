import { calendarCode } from './code'

it('is the same for the same calendar and secret, and for no other', async () => {
  const code = await calendarCode('a secret', 'colleague@example.com')
  expect(code).toMatch(/^[\w-]{22}$/)
  expect(await calendarCode('a secret', 'colleague@example.com')).toBe(code)
  expect(await calendarCode('a secret', 'colleague@example.org')).not.toBe(code)
  expect(await calendarCode('another secret', 'colleague@example.com')).not.toBe(code)
})
