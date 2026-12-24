import { describe, expect, it } from 'vitest'

import { StatusError } from './errors.js'
import { MailLimitError, MailLimits } from './mailLimits.js'

const makeLimits = () => new MailLimits({ now: () => new Date('2026-01-01T00:00:00.000Z') })
const sent = async () => undefined

describe('MailLimits', () => {
  it('gives the last place to one of the requests that ask at the same time', async () => {
    const limits = makeLimits()
    for (let index = 0; index < 4; index += 1) await limits.send('a@example.com', sent)
    let mails = 0
    const request = () =>
      limits.hold('a@example.com', async () => {
        await Promise.resolve()
        await limits.send('A@example.com', async () => {
          mails += 1
        })
      })

    expect(await Promise.all([request(), request(), request()])).toEqual([true, false, false])
    expect(mails).toBe(1)
  })

  it('gives a place back when nothing was sent', async () => {
    const limits = makeLimits()
    const fail = async () => {
      throw new StatusError('MailDeliveryError', 'refused', 500)
    }
    for (let index = 0; index < 6; index += 1) {
      expect(await limits.hold('a@example.com', sent)).toBe(true)
      await expect(limits.send('a@example.com', fail)).rejects.toThrow('refused')
      await limits.hold('a@example.com', () =>
        limits.send('a@example.com', fail).catch(() => undefined),
      )
    }

    for (let index = 0; index < 5; index += 1) await limits.send('a@example.com', sent)
    await expect(limits.send('a@example.com', sent)).rejects.toThrow(MailLimitError)
  })

  it('counts an email that may have gone before the connection dropped', async () => {
    const limits = makeLimits()
    const drop = async () => {
      throw new TypeError('fetch failed')
    }
    for (let index = 0; index < 5; index += 1) {
      await expect(limits.send('a@example.com', drop)).rejects.toThrow('fetch failed')
    }

    await expect(limits.send('a@example.com', sent)).rejects.toThrow(MailLimitError)
  })

  it('gives daily places back too, and counts a held one', async () => {
    const limits = makeLimits()
    for (let index = 0; index < 89; index += 1) await limits.send(`${index}@example.com`, sent)
    expect(await limits.hold('unsent@example.com', sent)).toBe(true)

    await limits.hold('last@example.com', async () => {
      expect(await limits.hold('late@example.com', sent)).toBe(false)
      await limits.send('last@example.com', sent)
    })
    expect(await limits.hold('later@example.com', sent)).toBe(false)
  })

  it('needs a place of its own for a second email in one request', async () => {
    const limits = makeLimits()
    await limits.hold('a@example.com', async () => {
      for (let index = 0; index < 5; index += 1) await limits.send('a@example.com', sent)
      await expect(limits.send('a@example.com', sent)).rejects.toThrow(MailLimitError)
    })
  })
})
