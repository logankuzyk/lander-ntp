import * as v from 'valibot'

import type { GoogleConfig } from './config.js'

/** Only to read events, and which calendars there are. */
export const googleScopes = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
]

/** Someone waits for the answer. */
const timeoutMs = 10_000

export type GoogleAccess = { expiresInSeconds: number; token: string }

/** What this server asks of Google. Each call fails with a `GoogleFailure`. */
export type GoogleGateway = {
  /** Google's own page, where the person chooses an account and agrees. */
  consentUrl: (state: string) => string
  /** What Google's page came back with, for the tokens. `scopes` are those the person agreed to. */
  exchange: (code: string) => Promise<{ access: GoogleAccess; refresh: string; scopes: string[] }>
  /** The id of the main calendar, which is the Google account's address. */
  mainCalendar: (accessToken: string) => Promise<string>
  /** `refused` when Google takes the refresh token no more, and the person has to agree again. */
  refresh: (refreshToken: string) => Promise<'refused' | GoogleAccess>
  /**
   * Ends all that the Google account agreed to for Lander, and so every other token of it too. One
   * that has ended already is no failure.
   */
  revoke: (refreshToken: string) => Promise<void>
}

/**
 * Google did not do what was asked. It says only how: Google's own words can hold a token or an
 * address, so none are kept, not even as the cause.
 */
export class GoogleFailure extends Error {
  readonly code: string
  override readonly name = 'GoogleFailure'

  constructor(why: 'NO_ANSWER' | 'UNREADABLE' | number) {
    super('Google did not do what was asked')
    this.code = typeof why === 'number' ? `HTTP_${why}` : why
  }
}

const text = v.pipe(v.string(), v.minLength(1))
const accessSchema = v.object({
  access_token: text,
  expires_in: v.pipe(v.number(), v.minValue(1)),
})
const exchangeSchema = v.object({ ...accessSchema.entries, refresh_token: text, scope: v.string() })
const calendarSchema = v.object({ id: text })

const toAccess = (answer: v.InferOutput<typeof accessSchema>): GoogleAccess => ({
  expiresInSeconds: answer.expires_in,
  token: answer.access_token,
})

export function createGoogleGateway(
  { clientId, clientSecret }: Pick<GoogleConfig, 'clientId' | 'clientSecret'>,
  redirectUrl: string,
  fetcher: typeof fetch = (...args) => fetch(...args),
): GoogleGateway {
  const ask = async (url: string, init: RequestInit = {}) => {
    try {
      const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
      return { body: (await response.json().catch(() => undefined)) as unknown, response }
    } catch {
      throw new GoogleFailure('NO_ANSWER')
    }
  }
  const post = (path: 'revoke' | 'token', fields: Record<string, string>) =>
    ask(`https://oauth2.googleapis.com/${path}`, {
      body: new URLSearchParams(fields),
      method: 'POST',
    })
  const isError = (body: unknown, error: string) =>
    typeof body === 'object' && body !== null && 'error' in body && body.error === error
  const read = <T>(
    schema: v.GenericSchema<unknown, T>,
    { body, response }: Awaited<ReturnType<typeof ask>>,
  ): T => {
    if (!response.ok) throw new GoogleFailure(response.status)
    const result = v.safeParse(schema, body)
    if (!result.success) throw new GoogleFailure('UNREADABLE')
    return result.output
  }

  return {
    consentUrl: (state) => {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      url.search = new URLSearchParams({
        access_type: 'offline',
        client_id: clientId,
        // Google gives a refresh token only when the person has just agreed.
        prompt: 'consent select_account',
        redirect_uri: redirectUrl,
        response_type: 'code',
        scope: googleScopes.join(' '),
        state,
      }).toString()
      return url.href
    },
    exchange: async (code) => {
      const answer = read(
        exchangeSchema,
        await post('token', {
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUrl,
        }),
      )
      return {
        access: toAccess(answer),
        refresh: answer.refresh_token,
        scopes: answer.scope.split(' '),
      }
    },
    mainCalendar: async (accessToken) => {
      const answer = await ask(
        'https://www.googleapis.com/calendar/v3/users/me/calendarList/primary?fields=id',
        { headers: { authorization: `Bearer ${accessToken}` } },
      )
      return read(calendarSchema, answer).id
    },
    refresh: async (refreshToken) => {
      const answer = await post('token', {
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      })
      if (!answer.response.ok && isError(answer.body, 'invalid_grant')) return 'refused'
      return toAccess(read(accessSchema, answer))
    },
    revoke: async (refreshToken) => {
      const { body, response } = await post('revoke', { token: refreshToken })
      if (!response.ok && !isError(body, 'invalid_token')) throw new GoogleFailure(response.status)
    },
  }
}

/** A Google in memory, for tests. Each code is a Google account that agreed. */
export class FakeGoogleGateway implements GoogleGateway {
  /** By code: the address, and what was agreed to. */
  readonly codes = new Map<string, { account: string; scopes?: string[] }>()
  /** The refresh tokens that work, and whose they are. */
  readonly grants = new Map<string, string>()
  isDown = false
  readonly revoked: string[] = []
  private made = 0
  private readonly tokens = new Map<string, string>()

  consentUrl(state: string) {
    return `https://accounts.google.invalid/consent?state=${state}`
  }

  async exchange(code: string) {
    this.answer()
    const agreed = this.codes.get(code)
    if (!agreed) throw new GoogleFailure(400)
    this.codes.delete(code)
    const refresh = `refresh-${(this.made += 1)}`
    this.grants.set(refresh, agreed.account)
    return {
      access: this.makeAccess(agreed.account),
      refresh,
      scopes: agreed.scopes ?? googleScopes,
    }
  }

  async mainCalendar(accessToken: string) {
    this.answer()
    const account = this.tokens.get(accessToken)
    if (!account) throw new GoogleFailure(401)
    return account
  }

  async refresh(refreshToken: string) {
    this.answer()
    const account = this.grants.get(refreshToken)
    return account ? this.makeAccess(account) : ('refused' as const)
  }

  /** As Google does, for all of the account's tokens at once. */
  async revoke(refreshToken: string) {
    this.answer()
    this.revoked.push(refreshToken)
    const account = this.grants.get(refreshToken)
    for (const [token, owner] of this.grants) if (owner === account) this.grants.delete(token)
  }

  private answer() {
    if (this.isDown) throw new GoogleFailure('NO_ANSWER')
  }

  private makeAccess(account: string): GoogleAccess {
    const token = `access-${(this.made += 1)}`
    this.tokens.set(token, account)
    return { expiresInSeconds: 3600, token }
  }
}
