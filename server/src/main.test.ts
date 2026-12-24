import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { fakePrices } from './config.js'
import { startServer } from './main.js'

describe('startServer shutdown', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'force-closes a stalled connection and closes the database after %s',
    async (signal) => {
      const db = new DatabaseSync(':memory:')
      const server = await startServer({
        config: {
          authSecret: 'a'.repeat(32),
          databasePath: ':memory:',
          nodeEnv: 'test',
          port: 0,
          serverUrl: 'http://localhost:3000',
          trustAnyExtensionOrigin: false,
          trustedExtensionIds: ['ocglhjclnhfbgbccffinhioaangigioa'],
        },
        db,
        shutdownTimeoutMs: 25,
      })

      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')

      // The request line and headers never finish, so Node counts the connection as busy and only
      // the forced close at the end of the shutdown timeout can end it.
      const received = once(server, 'connection')
      const socket = connect(address.port, '127.0.0.1')
      socket.on('error', () => undefined)
      const socketClosed = once(socket, 'close')
      socket.write('POST /health HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n')
      await received
      // Give the server a moment to read the partial headers, after which the connection is busy.
      await new Promise((resolve) => setTimeout(resolve, 50))

      try {
        process.emit(signal)
        await socketClosed
        expect(db.isOpen).toBe(false)
      } finally {
        server.closeAllConnections()
        if (db.isOpen) db.close()
      }
    },
  )
})

describe('startServer', () => {
  it('names what an interrupted restore left beside the database', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lander-start-'))
    const old = `lander.sqlite.old-${randomUUID()}`
    writeFileSync(join(directory, old), '')
    writeFileSync(join(directory, 'lander.sqlite.older'), '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const server = await startServer({
        config: {
          authSecret: 'a'.repeat(32),
          databasePath: join(directory, 'lander.sqlite'),
          nodeEnv: 'test',
          port: 0,
          serverUrl: 'http://localhost:3000',
          trustAnyExtensionOrigin: false,
          trustedExtensionIds: [],
        },
      })
      await once(server, 'listening')
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      await closed

      expect(warn).toHaveBeenCalledOnce()
      expect(warn.mock.calls[0]?.[0]).toContain(old)
      expect(warn.mock.calls[0]?.[0]).not.toContain('older')
      expect(warn.mock.calls[0]?.[0]).toMatch(/deleted accounts/)
    } finally {
      warn.mockRestore()
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('sells through the Stripe that its settings name', async () => {
    const db = new DatabaseSync(':memory:')
    const reviewer = { reviewerCode: '123456', reviewerEmail: 'reviewer@example.com' }
    const server = await startServer({
      config: {
        ...reviewer,
        authSecret: 'a'.repeat(32),
        billing: {
          checkoutTaxMode: 'managed_payments',
          fakeStripe: true,
          prices: fakePrices,
          sellingEnabled: true,
          stripeMode: 'test',
        },
        databasePath: ':memory:',
        nodeEnv: 'test',
        port: 0,
        serverUrl: 'http://localhost:3000',
        trustAnyExtensionOrigin: true,
        trustedExtensionIds: [],
      },
      db,
    })
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
    const post = (path: string, body: object, token = '') =>
      fetch(`http://127.0.0.1:${address.port}${path}`, {
        body: JSON.stringify(body),
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          origin: 'chrome-extension://ocglhjclnhfbgbccffinhioaangigioa',
        },
        method: 'POST',
      })
    try {
      const email = reviewer.reviewerEmail
      await post('/api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })
      const signedIn = await post('/api/auth/sign-in/email-otp', {
        email,
        otp: reviewer.reviewerCode,
      })
      const token = signedIn.headers.get('set-auth-token') ?? ''
      const checkout = await post('/v1/billing/checkout', { plan: 'yearly' }, token)
      expect(checkout.status).toBe(200)
      expect(await checkout.json()).toEqual({ url: 'https://checkout.stripe.invalid/1' })
    } finally {
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      server.closeAllConnections()
      await closed
    }
  })
})
