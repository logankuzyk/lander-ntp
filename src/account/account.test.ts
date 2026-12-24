import { browser } from 'wxt/browser'

import { AccountClient } from './account'
import config from './config'

const response = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  })

describe('account', () => {
  let account: AccountClient

  beforeEach(async () => {
    vi.spyOn(document, 'addEventListener')
    account = new AccountClient()
    await browser.storage.local.clear()
    vi.stubEnv('BROWSER', 'firefox')
    vi.spyOn(browser.permissions, 'request').mockResolvedValue(true as never)
    vi.spyOn(browser.permissions, 'contains').mockResolvedValue(true as never)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(200, { success: true })))
    await account.initialize()
  })

  afterEach(() => {
    // Each test's client listens for as long as its page is open.
    for (const [type, listener] of vi.mocked(document.addEventListener).mock.calls) {
      document.removeEventListener(type, listener)
    }
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each(['chrome', 'edge', 'firefox'])(
    'shows no notice without a stored account on %s, even without consent',
    async (browserName) => {
      vi.stubEnv('BROWSER', browserName)
      vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)

      await account.initialize()

      expect(account.state).toEqual({ notice: 'none', status: 'signed-out' })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('asks for consent inside Send code before making the request', async () => {
    const order: string[] = []
    vi.spyOn(browser.permissions, 'request').mockImplementation(async () => {
      order.push('permission')
      return true as never
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        order.push('fetch')
        return response(200, { success: true })
      }),
    )

    await expect(account.sendCode('person@example.com')).resolves.toMatchObject({ ok: true })
    expect(order).toEqual(['permission', 'fetch'])
  })

  it('does not send a code when Firefox consent is refused', async () => {
    vi.spyOn(browser.permissions, 'request').mockResolvedValue(false as never)
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)

    await expect(account.sendCode('person@example.com')).resolves.toMatchObject({
      error: 'consent-refused',
      ok: false,
    })
    expect(fetcher).not.toHaveBeenCalled()
    expect(account.state).toMatchObject({ notice: 'paused-no-consent' })
  })

  it.each(['chrome', 'edge'])(
    'sends a code without requesting permissions on %s',
    async (browserName) => {
      vi.stubEnv('BROWSER', browserName)
      const request = vi.spyOn(browser.permissions, 'request').mockResolvedValue(false as never)

      await expect(account.sendCode('person@example.com')).resolves.toMatchObject({ ok: true })
      expect(request).not.toHaveBeenCalled()
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )

  it('requests a code, verifies it, and then reports the signed-in account', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(200, { success: true }))
      .mockResolvedValueOnce(
        response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
    vi.stubGlobal('fetch', fetcher)

    await expect(account.sendCode('person@example.com')).resolves.toMatchObject({ ok: true })
    await expect(account.verify('person@example.com', '123456')).resolves.toMatchObject({
      ok: true,
    })

    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      `${config.serverUrl}/api/auth/email-otp/send-verification-otp`,
      `${config.serverUrl}/api/auth/sign-in/email-otp`,
      `${config.serverUrl}/v1/me`,
    ])
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
      email: 'person@example.com',
      type: 'sign-in',
    })
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      email: 'person@example.com',
      otp: '123456',
    })
    expect(fetcher.mock.calls.every(([, init]) => init?.credentials === 'omit')).toBe(true)
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has('authorization')).toBe(false)
    expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get('authorization')).toBe(
      'Bearer token-a',
    )
    expect(account.state).toEqual({
      email: 'person@example.com',
      notice: 'none',
      status: 'signed-in',
    })
  })

  it('reports a pending device and loads the device list after verification', async () => {
    const devices = [
      {
        browser: 'Firefox',
        createdAt: '2026-01-01T00:00:00.000Z',
        current: false,
        id: 'device/a',
        lastUsedAt: '2026-01-02T00:00:00.000Z',
        os: 'Linux',
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: true }))
        .mockResolvedValueOnce(response(200, { devices, limit: 3, mustRemove: 4, pending: true })),
    )

    await account.verify('person@example.com', '123456')

    expect(account.state).toEqual({
      devices,
      email: 'person@example.com',
      mustRemove: 4,
      notice: 'none',
      status: 'pending-device',
    })
  })

  it('admits a pending device after one other device is removed', async () => {
    const devices = [
      {
        browser: 'Firefox',
        createdAt: '2026-01-01T00:00:00.000Z',
        current: false,
        id: 'old',
        lastUsedAt: '2026-01-02T00:00:00.000Z',
        os: 'Linux',
      },
      {
        browser: 'Chrome',
        createdAt: '2026-01-03T00:00:00.000Z',
        current: true,
        id: 'new',
        lastUsedAt: '2026-01-03T00:00:00.000Z',
        os: 'macOS',
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: true }))
        .mockResolvedValueOnce(response(200, { devices, limit: 3, pending: true }))
        .mockResolvedValueOnce(response(204))
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false })),
    )

    await account.verify('person@example.com', '123456')
    await account.removeDevice('old')

    expect(account.state).toMatchObject({ email: 'person@example.com', status: 'signed-in' })
  })

  it('keeps the signed-in account when account deletion fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
        .mockResolvedValueOnce(response(500, { error: 'failed' })),
    )

    await account.verify('person@example.com', '123456')
    await expect(account.deleteAccount()).resolves.toEqual({ error: 'http-error', ok: false })

    expect(account.state.status).toBe('signed-in')
  })

  it('stores the fetched device list in signed-in state and removes only the selected device', async () => {
    const devices = [
      {
        browser: 'Firefox',
        createdAt: '2026-01-01T00:00:00.000Z',
        current: false,
        id: 'older-device',
        lastUsedAt: '2026-01-02T00:00:00.000Z',
        os: 'Linux',
      },
      {
        browser: 'Chrome',
        createdAt: '2026-01-03T00:00:00.000Z',
        current: true,
        id: 'this-device',
        lastUsedAt: '2026-01-03T00:00:00.000Z',
        os: 'macOS',
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
        .mockResolvedValueOnce(response(200, { devices, limit: 3, pending: false }))
        .mockResolvedValueOnce(response(204)),
    )

    await account.verify('person@example.com', '123456')
    await account.devices()
    expect(account.state).toMatchObject({ devices, status: 'signed-in' })

    await account.removeDevice('older-device')

    expect(account.state).toMatchObject({ devices: [devices[1]], status: 'signed-in' })
  })

  it('lists and removes devices, then deletes the account with bearer requests', async () => {
    const devices = [
      {
        browser: 'Firefox',
        createdAt: '2026-01-01T00:00:00.000Z',
        current: false,
        id: 'device/a',
        lastUsedAt: '2026-01-02T00:00:00.000Z',
        os: 'Linux',
      },
    ]
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockResolvedValueOnce(response(200, { devices, limit: 3, pending: false }))
      .mockResolvedValueOnce(response(204))
      .mockResolvedValueOnce(response(204))
    vi.stubGlobal('fetch', fetcher)
    await account.verify('person@example.com', '123456')

    await expect(account.devices()).resolves.toEqual({ ok: true, value: devices })
    await expect(account.removeDevice('device/a')).resolves.toMatchObject({ ok: true })
    await expect(account.deleteAccount()).resolves.toMatchObject({ ok: true })

    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      expect.stringContaining('/api/auth/sign-in/email-otp'),
      expect.stringContaining('/v1/me'),
      expect.stringContaining('/v1/devices'),
      `${config.serverUrl}/v1/devices/device%2Fa`,
      expect.stringContaining('/v1/account'),
    ])
    expect(fetcher.mock.calls.slice(2).every(([, init]) => init?.credentials === 'omit')).toBe(true)
    expect(
      fetcher.mock.calls
        .slice(2)
        .every(([, init]) => new Headers(init?.headers).get('authorization') === 'Bearer token-a'),
    ).toBe(true)
    expect(account.state.status).toBe('signed-out')
    expect(await browser.storage.local.get('account')).toEqual({})
  })

  it('clears the saved token and announces sign-out elsewhere on a 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(401, { error: 'signed_out' })),
    )

    await account.verify('person@example.com', '123456')

    expect(account.state).toMatchObject({ notice: 'signed-out-elsewhere', status: 'signed-out' })
    expect(await browser.storage.local.get('account')).toEqual({})
    expect(await browser.storage.sync.get(null)).toEqual({})
  })

  it('uses the entered email when /v1/me omits it', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { pending: false })),
    )

    await account.verify('person@example.com', '123456')

    expect(account.state).toEqual({
      email: 'person@example.com',
      notice: 'none',
      status: 'signed-in',
    })
  })

  it('returns a typed network error instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(account.sendCode('person@example.com')).resolves.toEqual({
      error: 'network-error',
      ok: false,
    })
  })

  it('identifies a rate limit separately from other HTTP and network errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(429, { error: 'rate_limited' })))

    await expect(account.sendCode('person@example.com')).resolves.toEqual({
      error: 'too-many-tries',
      ok: false,
    })
  })

  it('returns an invalid-response result when a successful response has invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })))

    await expect(account.sendCode('person@example.com')).resolves.toEqual({
      error: 'invalid-response',
      ok: false,
    })
  })

  it('keeps the signed-out notice clear when there is no stored token', async () => {
    await account.signOut()

    expect(account.state).toEqual({ notice: 'none', status: 'signed-out' })
  })

  it('refreshes account state when the tab becomes visible, not when it is hidden', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
    vi.stubGlobal('fetch', fetcher)
    await account.verify('person@example.com', '123456')
    const visibility = vi.spyOn(document, 'visibilityState', 'get')

    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetcher).toHaveBeenCalledTimes(2)

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('keeps an older stale token after successful sign-out so a later sign-in can revoke it', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response(200, { token: 'token-a', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(
        response(200, { token: 'token-b', user: { email: 'person@example.com' } }),
      )
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockResolvedValueOnce(response(204))
      .mockResolvedValueOnce(
        response(200, { token: 'token-c', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { success: true }))
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
    vi.stubGlobal('fetch', fetcher)

    await account.verify('person@example.com', '111111')
    await account.signOut()
    await account.verify('person@example.com', '222222')
    await account.signOut()
    await account.verify('person@example.com', '333333')

    expect(new Headers(fetcher.mock.calls[8]?.[1]?.headers).get('authorization')).toBe(
      'Bearer token-a',
    )
  })

  it('does not sign out over the network after consent withdrawal and revokes the token after the next sign-in', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response(200, { token: 'old-token', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockResolvedValueOnce(
        response(200, { token: 'new-token', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { success: true }))
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
    vi.stubGlobal('fetch', fetcher)
    const contains = vi.spyOn(browser.permissions, 'contains')

    await account.verify('person@example.com', '111111')
    contains.mockResolvedValue(false as never)
    await expect(account.signOut()).resolves.toEqual({ error: 'consent-refused', ok: false })

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(await browser.storage.local.get('account')).toEqual({
      account: { email: 'person@example.com', staleToken: 'old-token' },
    })
    expect(account.state).toMatchObject({ notice: 'paused-no-consent', status: 'signed-out' })

    contains.mockResolvedValue(true as never)
    await expect(account.verify('person@example.com', '222222')).resolves.toMatchObject({
      ok: true,
    })

    expect(fetcher).toHaveBeenCalledTimes(5)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      `${config.serverUrl}/api/auth/sign-in/email-otp`,
      `${config.serverUrl}/v1/me`,
      `${config.serverUrl}/api/auth/sign-in/email-otp`,
      `${config.serverUrl}/api/auth/sign-out`,
      `${config.serverUrl}/v1/me`,
    ])
    expect(new Headers(fetcher.mock.calls[3]?.[1]?.headers).get('authorization')).toBe(
      'Bearer old-token',
    )
  })

  it('does not make account requests after consent is withdrawn', async () => {
    await browser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
    vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)

    await account.initialize()

    expect(fetcher).not.toHaveBeenCalled()
    expect(account.state).toMatchObject({ notice: 'paused-no-consent', status: 'signed-out' })
  })

  it('keeps page storage untouched when sign-out cannot reach the server and retries the old token after sign-in', async () => {
    const pageItem = { preserved: true }
    await browser.storage.local.set({ pageItem })
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response(200, { token: 'old-token', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        response(200, { token: 'new-token', user: { email: 'person@example.com' } }),
      )
      .mockResolvedValueOnce(response(200, { success: true }))
      .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false }))
    vi.stubGlobal('fetch', fetcher)

    await account.verify('person@example.com', '123456')
    await expect(account.signOut()).resolves.toMatchObject({ error: 'network-error', ok: false })
    expect(await browser.storage.local.get('pageItem')).toEqual({ pageItem })
    expect(account.state.status).toBe('signed-out')

    await account.verify('person@example.com', '654321')
    expect(new Headers(fetcher.mock.calls[4]?.[1]?.headers).get('authorization')).toBe(
      'Bearer old-token',
    )
  })

  it('keeps account credentials in local storage and out of every other storage area', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          response(200, { token: 'secret-token', user: { email: 'person@example.com' } }),
        )
        .mockResolvedValueOnce(response(200, { email: 'person@example.com', pending: false })),
    )

    await account.verify('person@example.com', '123456')

    for (const [name, area] of Object.entries(browser.storage)) {
      if (typeof area !== 'object' || area === null || !('get' in area)) continue
      const value = await (area as { get: (key: null) => Promise<unknown> }).get(null)
      if (name === 'local') {
        expect(value).toMatchObject({
          account: { email: 'person@example.com', token: 'secret-token' },
        })
      } else {
        expect(JSON.stringify(value)).not.toContain('secret-token')
      }
    }
  })

  describe('sync state', () => {
    const SYNCED = {
      sync: {
        checkedAt: 5,
        email: 'person@example.com',
        known: { layout: '{"v":2}' },
        lastSyncedAt: 5,
        refused: {},
        seen: 3,
        tag: 'one.3',
        v: 1,
      },
      'sync-choice': { email: 'person@example.com', state: 'complete', v: 1 },
      'sync-edit:layout': { content: '{}', email: 'person@example.com', id: 'one' },
    }
    const signInAs = async (email: string) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(response(200, { token: 'token', user: { email } }))
          .mockResolvedValueOnce(response(200, { email, pending: false }))
          .mockImplementation(async () => response(204)),
      )
      await expect(account.verify(email, '123456')).resolves.toMatchObject({ ok: true })
    }
    const syncState = () => browser.storage.local.get(Object.keys(SYNCED))

    beforeEach(() => browser.storage.local.set(SYNCED))

    it('is cleared with the account when it is deleted', async () => {
      await signInAs('person@example.com')
      await expect(account.deleteAccount()).resolves.toMatchObject({ ok: true })
      expect(await browser.storage.local.get(null)).toEqual({})
    })

    it('is cleared by a sign-in with another email', async () => {
      await signInAs('other@example.com')
      expect(await browser.storage.local.get(null)).toEqual({
        account: { email: 'other@example.com', token: 'token' },
      })
    })

    it('is cleared when only the answer to the question is left, from another email', async () => {
      await browser.storage.local.remove('sync')
      await signInAs('other@example.com')
      expect(await syncState()).toEqual({})
    })

    it('is kept by a sign-in with the same email, which reads the account in full', async () => {
      await signInAs('person@example.com')
      const { email, known, lastSyncedAt, refused, v } = SYNCED.sync
      expect(await syncState()).toEqual({
        ...SYNCED,
        sync: { email, hasReturned: true, known, lastSyncedAt, refused, v },
      })
    })

    it('is kept at sign-out', async () => {
      await browser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
      await account.signOut()
      expect(await syncState()).toEqual(SYNCED)
    })
  })

  describe('a sign-in that is given up', () => {
    const EMAIL = 'person@example.com'
    /** Answers as the server does, gives up at one of the steps, and keeps the revoked tokens. */
    const signInUntil = async (step: 'answer' | 'load' | 'start' | 'store', isUp = true) => {
      const giveUp = new AbortController()
      const revoked: (string | null)[] = []
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname
        if (path === '/api/auth/sign-out') {
          if (!isUp) throw new TypeError('offline')
          revoked.push(new Headers(init.headers).get('authorization'))
          return response(200, { success: true })
        }
        if (path === '/v1/me') {
          if (step === 'load') giveUp.abort()
          return response(200, { email: EMAIL, pending: false })
        }
        if (step === 'answer') giveUp.abort()
        return response(200, { token: 'given-up', user: { email: EMAIL } })
      })
      const set = browser.storage.local.set.bind(browser.storage.local)
      const get = browser.storage.local.get.bind(browser.storage.local)
      vi.spyOn(browser.storage.local, 'set').mockImplementation(async (items: object) => {
        if (step === 'store' && JSON.stringify(items).includes('"token":"given-up"')) giveUp.abort()
        await set(items)
      })
      let loaded = false
      vi.spyOn(browser.storage.local, 'get').mockImplementation((async (keys: never) => {
        if (step === 'start' && loaded) giveUp.abort()
        return get(keys)
      }) as never)
      const real = fetch
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const answer = await real(url, init)
        if (url.endsWith('/v1/me')) loaded = true
        return answer
      })
      const result = await account.verify(EMAIL, '123456', giveUp.signal)
      expect(giveUp.signal.aborted).toBe(true)
      expect(result.ok).toBe(false)
      return revoked
    }
    const stored = async (key: string) => (await browser.storage.local.get(key))[key]

    it.each(['answer', 'load', 'start', 'store'] as const)(
      'leaves nobody signed in, and ends the session, when it is at the %s',
      async (step) => {
        expect(await signInUntil(step)).toEqual(['Bearer given-up'])
        expect(account.state.status).toBe('signed-out')
        expect(await account.session()).toBeNull()
        expect((await stored('account')) ?? null).toBeNull()
        expect(await stored('given-up-sessions')).toEqual([])
      },
    )

    it('is ended later when the server cannot be reached, as is an older sign-out', async () => {
      await browser.storage.local.set({ account: { email: EMAIL, staleToken: 'older' } })
      await signInUntil('answer', false)
      expect(await stored('account')).toEqual({ email: EMAIL, staleToken: 'older' })
      expect(await stored('given-up-sessions')).toEqual(['given-up'])

      const revoked: (string | null)[] = []
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        revoked.push(new Headers(init.headers).get('authorization'))
        return response(200, { success: true })
      })
      await account.revokeStale()
      expect(revoked).toEqual(['Bearer older', 'Bearer given-up'])
      expect((await stored('account')) ?? null).toBeNull()
      expect(await stored('given-up-sessions')).toEqual([])
    })

    it('sends no more of them once consent is taken back', async () => {
      await browser.storage.local.set({ 'given-up-sessions': ['one', 'two'] })
      const fetcher = vi.fn(async () => {
        vi.mocked(browser.permissions.contains).mockResolvedValue(false as never)
        return response(200, { success: true })
      })
      vi.stubGlobal('fetch', fetcher)
      await account.revokeStale()
      expect(fetcher).toHaveBeenCalledOnce()
      expect(await stored('given-up-sessions')).toEqual(['two'])
    })
  })

  describe('a token the server has not revoked', () => {
    const stored = async () => (await browser.storage.local.get('account')).account
    const answer = (reply: () => Promise<Response>) => {
      const fetcher = vi.fn<typeof fetch>(reply)
      vi.stubGlobal('fetch', fetcher)
      return fetcher
    }

    beforeEach(() =>
      browser.storage.local.set({ account: { email: 'person@example.com', token: 'old-token' } }),
    )

    it.each([
      ['a 5xx', async () => response(503)],
      ['a request the server does not take', async () => response(415)],
      ['no connection', async () => Promise.reject(new TypeError('offline'))],
    ])('is kept when sign-out meets %s, and revoked at the next chance', async (_name, reply) => {
      answer(reply)
      await expect(account.signOut()).resolves.toMatchObject({ ok: false })
      expect(account.state).toEqual({ notice: 'none', status: 'signed-out' })
      const kept = { email: 'person@example.com', staleToken: 'old-token' }
      expect(await stored()).toEqual(kept)

      await account.revokeStale()
      expect(await stored()).toEqual(kept)

      const fetcher = answer(async () => response(200, { success: true }))
      await account.revokeStale()
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        `${config.serverUrl}/api/auth/sign-out`,
      ])
      const [, init] = fetcher.mock.calls[0]!
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer old-token')
      expect(await stored()).toBeUndefined()
      await account.revokeStale()
      expect(fetcher).toHaveBeenCalledOnce()
    })

    it.each(['signOut', 'revokeStale'] as const)(
      'is revoked by %s with a JSON body, without which the server answers 415',
      async (how) => {
        if (how === 'revokeStale') {
          await browser.storage.local.set({
            account: { email: 'person@example.com', staleToken: 'old-token' },
          })
        }
        const fetcher = answer(async () => response(200, { success: true }))
        await account[how]()

        expect(fetcher).toHaveBeenCalledOnce()
        const [url, init] = fetcher.mock.calls[0]!
        const request = new Request(url as string, init)
        expect(request.url).toBe(`${config.serverUrl}/api/auth/sign-out`)
        expect(request.method).toBe('POST')
        expect(request.headers.get('content-type')).toBe('application/json')
        expect(request.headers.get('authorization')).toBe('Bearer old-token')
        expect(await request.text()).toBe('{}')
      },
    )

    it('is dropped when the server no longer knows it, with no notice', async () => {
      await browser.storage.local.set({
        account: { email: 'person@example.com', staleToken: 'gone', token: 'token' },
      })
      answer(async () => response(401))
      await account.revokeStale()
      expect(await stored()).toEqual({ email: 'person@example.com', token: 'token' })
      expect(account.state.notice).toBe('none')
    })

    it('waits for Firefox’s consent', async () => {
      await browser.storage.local.set({
        account: { email: 'person@example.com', staleToken: 'old-token' },
      })
      vi.spyOn(browser.permissions, 'contains').mockResolvedValue(false as never)
      const fetcher = answer(async () => response(200))
      await account.revokeStale()
      expect(fetcher).not.toHaveBeenCalled()
    })

    it('is out of use before the server is asked, so nothing is sent as the signed-out account', async () => {
      const during: unknown[] = []
      answer(async () => {
        during.push(await stored(), await account.session())
        return response(204)
      })
      await account.signOut()
      expect(during).toEqual([{ email: 'person@example.com', staleToken: 'old-token' }, null])
      expect(await stored()).toBeUndefined()
    })

    it('does not take a new sign-in with it when the revoking ends late', async () => {
      const signedIn = { email: 'person@example.com', staleToken: 'old-token', token: 'new-token' }
      answer(async () => {
        await browser.storage.local.set({ account: signedIn })
        return response(204)
      })
      await account.signOut()
      expect(await stored()).toEqual({ email: 'person@example.com', token: 'new-token' })
    })

    it('does not take a later one with it', async () => {
      const later = { email: 'person@example.com', staleToken: 'later-token' }
      answer(async () => {
        await browser.storage.local.set({ account: later })
        return response(204)
      })
      await account.signOut()
      expect(await stored()).toEqual(later)
    })
  })

  it('shows the stored account when the server cannot be reached to load it', async () => {
    await browser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await account.initialize()
    expect(account.state).toEqual({
      email: 'person@example.com',
      notice: 'none',
      status: 'signed-in',
    })
  })

  it('does not sign back in with an answer that comes after sign-out', async () => {
    await browser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await browser.storage.local.remove('account')
        return response(200, { email: 'person@example.com', pending: false })
      }),
    )
    await account.initialize()
    expect(account.state.status).toBe('signed-out')
  })

  it('still says it was signed out elsewhere when the Account section opens after', async () => {
    await browser.storage.local.set({ account: { email: 'person@example.com', token: 'token' } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(401)))
    await account.send('token', '/v1/sync')
    await account.initialize()
    expect(account.state).toEqual({ notice: 'signed-out-elsewhere', status: 'signed-out' })
  })
})
