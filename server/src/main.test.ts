import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createApp } from './app.js'
import { fakePrices, type ServerConfig } from './config.js'
import { createProcessProcessor } from './imageProcess.js'
import { startServer } from './main.js'
import { Sweeps } from './sweeps.js'

vi.mock('./imageProcess.js', { spy: true })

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

describe('startServer shutdown and the sweeps', () => {
  /** A server with a sweep that ends when it is told to, and not when it is stopped. */
  async function start(shutdownTimeoutMs: number) {
    const db = new DatabaseSync(':memory:')
    const sweeps = new Sweeps({ now: () => new Date() })
    let end = () => undefined as void
    const ended = new Promise<void>((resolve) => {
      end = resolve
    })
    sweeps.register('slow', () => ended)
    const server = await startServer({
      config: {
        authSecret: 'a'.repeat(32),
        databasePath: ':memory:',
        nodeEnv: 'test',
        port: 0,
        serverUrl: 'http://localhost:3000',
        trustAnyExtensionOrigin: false,
        trustedExtensionIds: [],
      },
      db,
      shutdownTimeoutMs,
      sweeps,
    })
    await once(server, 'listening')
    return { db, end, server, sweeps }
  }

  it('starts the sweeps, but not in tests', async () => {
    const sweeps = new Sweeps({ now: () => new Date() })
    const start = vi.spyOn(sweeps, 'start')
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    for (const nodeEnv of ['test', 'development'] as const) {
      expect(start).not.toHaveBeenCalled()
      const server = await startServer({
        config: {
          authSecret: 'a'.repeat(32),
          databasePath: ':memory:',
          nodeEnv,
          port: 0,
          serverUrl: 'http://localhost:3000',
          trustAnyExtensionOrigin: false,
          trustedExtensionIds: [],
        },
        db: new DatabaseSync(':memory:'),
        objectStore: {
          delete: async () => undefined,
          get: async () => undefined,
          // A dump from the future, so that none is made now.
          list: async () => [{ key: 'dumps/lander-29990101T031700Z.db.gz' }],
          put: async () => undefined,
        },
        sweeps,
      })
      await once(server, 'listening')
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      await closed
    }
    expect(start).toHaveBeenCalledOnce()
    info.mockRestore()
  })

  it.each(['before', 'after'])('closes the database at once %s a sweep', async (when) => {
    const { db, end, server, sweeps } = await start(10_000)
    end()
    if (when === 'after') await sweeps.run()
    const closed = once(server, 'close')
    process.emit('SIGTERM')
    await closed
    expect(db.isOpen).toBe(false)
  })

  it('waits for a sweep that is running before it closes the database', async () => {
    const { db, end, server, sweeps } = await start(10_000)
    const run = sweeps.run()
    const closed = once(server, 'close')
    process.emit('SIGTERM')
    await closed
    expect(db.isOpen).toBe(true)
    end()
    await run
    await vi.waitFor(() => expect(db.isOpen).toBe(false))
  })

  it('waits for a sweep no longer than the shutdown timeout', async () => {
    const { db, end, sweeps } = await start(25)
    const run = sweeps.run()
    process.emit('SIGTERM')
    await vi.waitFor(() => expect(db.isOpen).toBe(false))
    end()
    await run
  })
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

  it.each([
    ['production', undefined, true],
    ['production', 1, false],
    ['development', undefined, false],
  ] as const)('says that own photos are off: in %s, with a total of %s: %s', async (...given) => {
    const [nodeEnv, totalBytes, isSaid] = given
    const directory = mkdtempSync(join(tmpdir(), 'lander-start-'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const sweeps = new Sweeps({ now: () => new Date() })
    const register = vi.spyOn(sweeps, 'register')
    try {
      const server = await startServer({
        config: {
          authSecret: 'a'.repeat(32),
          databasePath: ':memory:',
          mailFrom: 'sign-in@example.com',
          mailReplyTo: 'privacy@example.com',
          nodeEnv,
          ...(totalBytes ? { photos: { directory, totalBytes } } : {}),
          port: 0,
          resendApiKey: 'made-up',
          serverUrl: 'http://localhost:3000',
          trustAnyExtensionOrigin: false,
          trustedExtensionIds: [],
        },
        db: new DatabaseSync(':memory:'),
        objectStore: {
          delete: async () => undefined,
          get: async () => undefined,
          list: async () => [{ key: 'dumps/lander-29990101T031700Z.db.gz' }],
          put: async () => undefined,
        },
        sweeps,
      })
      await once(server, 'listening')
      const converting = vi.mocked(createProcessProcessor).mock.lastCall?.[0]?.signal
      expect(converting?.aborted).toBe(totalBytes ? false : undefined)
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      // At once, and not when the last request has ended.
      expect(converting?.aborted).toBe(totalBytes ? true : undefined)
      await closed
      expect(warn.mock.calls.some(([line]) => String(line).includes('Own photos are off'))).toBe(
        isSaid,
      )
      expect(register.mock.calls.map(([name]) => name)).toEqual([
        ...(totalBytes ? ['photos'] : []),
        'google',
      ])
    } finally {
      warn.mockRestore()
      info.mockRestore()
      vi.mocked(createProcessProcessor).mockClear()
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
      // Together, so that a failure says what was answered.
      expect([signedIn.status, checkout.status, await checkout.text()]).toEqual([
        200,
        200,
        JSON.stringify({ url: 'https://checkout.stripe.invalid/1' }),
      ])
    } finally {
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      server.closeAllConnections()
      await closed
    }
  })

  it('spares both reviewers when it deletes unused accounts', async () => {
    const db = new DatabaseSync(':memory:')
    const config: ServerConfig = {
      authSecret: 'a'.repeat(32),
      databasePath: ':memory:',
      nodeEnv: 'development',
      port: 0,
      reviewerCode: '123456',
      reviewerEmail: 'reviewer@example.com',
      reviewerPaidEmail: 'reviewer-paid@example.com',
      serverUrl: 'http://localhost:3000',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: [],
    }
    const dumps: string[] = []
    const objectStore = {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async (key: string) => {
        dumps.push(key)
      },
    }
    // Makes the tables.
    await createApp({
      clock: { now: () => new Date() },
      config,
      db,
      getClientAddress: () => undefined,
      mailer: { send: async () => undefined },
      objectStore,
    })
    for (const id of ['person', 'reviewer', 'reviewer-paid']) {
      db.prepare(
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
         VALUES (?, '', ?, 1, '2020-01-01', '2020-01-01')`,
      ).run(id, `${id}@example.com`)
    }
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const server = await startServer({ config, db, objectStore })
    try {
      await vi.waitFor(() => expect(dumps.at(-1)).toMatch(/^dumps\//))
      expect(db.prepare('SELECT id FROM user ORDER BY id').all()).toEqual([
        { id: 'reviewer' },
        { id: 'reviewer-paid' },
      ])
    } finally {
      const closed = once(server, 'close')
      process.emit('SIGTERM')
      server.closeAllConnections()
      await closed
      info.mockRestore()
    }
  })
})
