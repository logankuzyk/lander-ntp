import { describe, expect, it, vi } from 'vitest'

import { createGoogleGateway, googleScopes } from './googleGateway.js'

// The shapes are those of https://developers.google.com/identity/protocols/oauth2/web-server and of
// the Calendar API's reference, written by hand. Nothing here was sent to Google.
const redirectUrl = 'https://lander.example.com/google/callback'
const client = { clientId: 'made-up.apps.googleusercontent.com', clientSecret: 'client-secret' }
const json = (body: unknown, status = 200) => Response.json(body, { status })

function makeGateway(answer: () => Promise<Response> | Response) {
  const fetcher = vi.fn<typeof fetch>(async () => answer())
  const sent = () => {
    const [url, init] = fetcher.mock.calls.at(-1)!
    return {
      fields: Object.fromEntries((init?.body as URLSearchParams | undefined) ?? []),
      init,
      url: String(url),
    }
  }
  return { fetcher, gateway: createGoogleGateway(client, redirectUrl, fetcher), sent }
}

describe('the Google adapter', () => {
  it('sends the person to Google for just the two scopes, and for a refresh token', () => {
    const url = new URL(makeGateway(() => json({})).gateway.consentUrl('made-up state&x'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      access_type: 'offline',
      client_id: client.clientId,
      prompt: 'consent select_account',
      redirect_uri: redirectUrl,
      response_type: 'code',
      scope:
        'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly',
      state: 'made-up state&x',
    })
    expect(url.href).not.toContain('client-secret')
  })

  it('exchanges a code', async () => {
    const { gateway, sent } = makeGateway(() =>
      json({
        access_token: 'access',
        expires_in: 3599,
        refresh_token: 'refresh',
        scope: googleScopes.join(' '),
        token_type: 'Bearer',
      }),
    )
    expect(await gateway.exchange('a code')).toEqual({
      access: { expiresInSeconds: 3599, token: 'access' },
      refresh: 'refresh',
      scopes: googleScopes,
    })
    expect(sent()).toMatchObject({
      fields: {
        client_id: client.clientId,
        client_secret: 'client-secret',
        code: 'a code',
        grant_type: 'authorization_code',
        redirect_uri: redirectUrl,
      },
      init: { method: 'POST' },
      url: 'https://oauth2.googleapis.com/token',
    })
  })

  it('asks for an access token, and hears that Google takes the other no more', async () => {
    let answer = json({ access_token: 'access', expires_in: 3599 })
    const { gateway, sent } = makeGateway(() => answer)
    expect(await gateway.refresh('refresh')).toEqual({ expiresInSeconds: 3599, token: 'access' })
    expect(sent().fields).toEqual({
      client_id: client.clientId,
      client_secret: 'client-secret',
      grant_type: 'refresh_token',
      refresh_token: 'refresh',
    })
    answer = json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)
    expect(await gateway.refresh('refresh')).toBe('refused')
    // This is for the owner to put right, and connecting again would not help.
    answer = json({ error: 'invalid_client' }, 401)
    await expect(gateway.refresh('refresh')).rejects.toMatchObject({ code: 'HTTP_401' })
  })

  it('asks for the main calendar with the token in no address', async () => {
    const { gateway, sent } = makeGateway(() => json({ id: 'person@example.com' }))
    expect(await gateway.mainCalendar('access')).toBe('person@example.com')
    expect(sent()).toMatchObject({
      init: { headers: { authorization: 'Bearer access' } },
      url: 'https://www.googleapis.com/calendar/v3/users/me/calendarList/primary?fields=id',
    })
  })

  it('revokes, and takes one that has ended for revoked', async () => {
    let answer = json({})
    const { gateway, sent } = makeGateway(() => answer)
    await gateway.revoke('refresh')
    expect(sent()).toMatchObject({
      fields: { token: 'refresh' },
      url: 'https://oauth2.googleapis.com/revoke',
    })
    answer = json({ error: 'invalid_token' }, 400)
    await gateway.revoke('refresh')
    answer = json({ error: 'server_error' }, 503)
    await expect(gateway.revoke('refresh')).rejects.toMatchObject({ code: 'HTTP_503' })
  })

  it.each<[string, () => Promise<Response> | Response, string]>([
    ['an error', () => json({ error: 'refresh person@example.com' }, 500), 'HTTP_500'],
    ['no JSON', () => new Response('refresh'), 'UNREADABLE'],
    ['an unknown shape', () => json({ access_token: '', refresh_token: 'refresh' }), 'UNREADABLE'],
    ['no network', () => Promise.reject(new TypeError('refresh')), 'NO_ANSWER'],
  ])('fails for %s, and repeats nothing of it', async (_name, answer, code) => {
    const { gateway } = makeGateway(answer)
    for (const work of [
      () => gateway.exchange('refresh'),
      () => gateway.refresh('refresh'),
      () => gateway.mainCalendar('refresh'),
    ]) {
      const error = (await work().catch((failure: unknown) => failure)) as Error
      expect(error).toMatchObject({ code, name: 'GoogleFailure' })
      expect(String(error.stack) + String(error.cause)).not.toMatch(/person@|: refresh/)
    }
  })

  it('gives up after ten seconds', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    const { gateway } = makeGateway(
      () =>
        new Promise((_resolve, reject) => {
          limit.signal.addEventListener('abort', () => reject(new Error('Timed out')))
        }),
    )
    const work = gateway.refresh('refresh')
    limit.abort()
    await expect(work).rejects.toMatchObject({ code: 'NO_ANSWER' })
    expect(timeout).toHaveBeenCalledWith(10_000)
    timeout.mockRestore()
  })
})
