import { describe, expect, it } from 'vitest'

import { loadBackupConfig, loadConfig } from './config.js'

describe('loadBackupConfig', () => {
  it('loads local restore paths without requiring an authentication secret', () => {
    expect(loadBackupConfig({})).toEqual({
      databasePath: expect.stringMatching(/\/server\/data\/lander\.sqlite$/),
      objectStoreDirectory: expect.stringMatching(/\/server\/data\/objects$/),
    })
  })
})

describe('loadConfig', () => {
  it('rejects a malformed optional heartbeat URL', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), HEARTBEAT_URL: 'not a URL' })).toThrow(
      /HEARTBEAT_URL/,
    )
  })

  it('rejects incomplete R2 credentials', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), R2_ACCOUNT_ID: 'account-id' })).toThrow(
      /must be set together/,
    )
  })

  it('rejects an authentication secret shorter than 32 characters', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'too-short' })).toThrow(/AUTH_SECRET/)
  })

  it('rejects production when a development-only origin switch is enabled', () => {
    expect(() =>
      loadConfig({
        AUTH_SECRET: 'a'.repeat(32),
        MAIL_FROM: 'Lander <sign-in@example.com>',
        MAIL_REPLY_TO: 'privacy@example.com',
        NODE_ENV: 'production',
        RESEND_API_KEY: 'test-only-mail-key',
        TRUST_ANY_EXTENSION_ORIGIN: 'true',
      }),
    ).toThrow(/production/i)
  })

  it('rejects an empty database path instead of opening a temporary database', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), DATABASE_PATH: '' })).toThrow(
      /DATABASE_PATH/,
    )
  })

  it('resolves the default database path from the server package', () => {
    expect(loadConfig({ AUTH_SECRET: 'a'.repeat(32) }).databasePath).toMatch(
      /\/server\/data\/lander\.sqlite$/,
    )
  })

  it('uses safe defaults for NODE_ENV and PORT', () => {
    const config = loadConfig({ AUTH_SECRET: 'a'.repeat(32) })

    expect(config.nodeEnv).toBe('development')
    expect(config.port).toBe(3000)
  })

  it('loads optional mail, reviewer and proxy settings without setting defaults', () => {
    const config = loadConfig({
      AUTH_SECRET: 'a'.repeat(32),
      MAIL_FROM: 'Lander <sign-in@example.com>',
      MAIL_REPLY_TO: 'privacy@example.com',
      RESEND_API_KEY: 'test-only-mail-key',
      REVIEWER_CODE: '482931',
      REVIEWER_EMAIL: 'Reviewer@Example.com',
      TRUST_PROXY_HEADER: 'cf-connecting-ip',
    })

    expect(config.resendApiKey).toBe('test-only-mail-key')
    expect(config.mailFrom).toBe('Lander <sign-in@example.com>')
    expect(config.mailReplyTo).toBe('privacy@example.com')
    expect(config.reviewerCode).toBe('482931')
    expect(config.reviewerEmail).toBe('reviewer@example.com')
    expect(config.trustProxyHeader).toBe('cf-connecting-ip')
    expect(loadConfig({ AUTH_SECRET: 'a'.repeat(32) })).toMatchObject({
      mailFrom: undefined,
      mailReplyTo: undefined,
      resendApiKey: undefined,
      reviewerCode: undefined,
      reviewerEmail: undefined,
      trustProxyHeader: undefined,
    })
  })

  it('requires complete production mail configuration and paired reviewer settings', () => {
    expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), NODE_ENV: 'production' })).toThrow(
      /RESEND_API_KEY/,
    )
    expect(() =>
      loadConfig({ AUTH_SECRET: 'a'.repeat(32), REVIEWER_EMAIL: 'reviewer@example.com' }),
    ).toThrow(/REVIEWER_EMAIL and REVIEWER_CODE/)
  })

  it('includes the store ID and parses additional trusted extension IDs', () => {
    const config = loadConfig({
      AUTH_SECRET: 'a'.repeat(32),
      TRUSTED_EXTENSION_IDS: 'edge-id, chrome-id, edge-id',
    })

    expect(config.trustedExtensionIds).toEqual([
      'ocglhjclnhfbgbccffinhioaangigioa',
      'edge-id',
      'chrome-id',
    ])
  })

  it('names invalid environment values and bounds the port', () => {
    const secret = 'a'.repeat(32)

    expect(() => loadConfig({ AUTH_SECRET: secret, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/)
    expect(() => loadConfig({ AUTH_SECRET: secret, PORT: 'not-a-port' })).toThrow(/PORT/)
    expect(() => loadConfig({ AUTH_SECRET: secret, PORT: '0' })).toThrow(/PORT/)
    expect(() => loadConfig({ AUTH_SECRET: secret, PORT: '99999' })).toThrow(/PORT/)
    expect(() => loadConfig({ AUTH_SECRET: ' '.repeat(32) })).toThrow(/AUTH_SECRET/)
  })

  const production = {
    AUTH_SECRET: 'a'.repeat(32),
    MAIL_FROM: 'Lander <sign-in@example.com>',
    MAIL_REPLY_TO: 'privacy@example.com',
    NODE_ENV: 'production',
    RESEND_API_KEY: 'test-only-mail-key',
  }

  it('reads the client address from Cloudflare in production unless another header is named', () => {
    expect(loadConfig(production).trustProxyHeader).toBe('cf-connecting-ip')
    expect(loadConfig({ ...production, TRUST_PROXY_HEADER: 'X-Real-IP' }).trustProxyHeader).toBe(
      'x-real-ip',
    )
  })

  it('knows its own address in production and in development', () => {
    expect(loadConfig(production).serverUrl).toBe('https://lander.logankuzyk.com')
    expect(loadConfig({ AUTH_SECRET: 'a'.repeat(32), PORT: '4000' }).serverUrl).toBe(
      'http://localhost:4000',
    )
    expect(loadConfig({ ...production, SERVER_URL: 'https://lander.example.com/' }).serverUrl).toBe(
      'https://lander.example.com',
    )
  })

  it.each(['not a URL', 'ftp://lander.example.com', 'https://lander.example.com/path'])(
    'rejects %s as its own address',
    (serverUrl) => {
      expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), SERVER_URL: serverUrl })).toThrow(
        /SERVER_URL/,
      )
    },
  )

  it('rejects a plain HTTP address in production', () => {
    expect(() => loadConfig({ ...production, SERVER_URL: 'http://lander.example.com' })).toThrow(
      /SERVER_URL/,
    )
  })

  it('names a wrong variable in the error, and never its value', () => {
    const names = [
      'AUTH_SECRET',
      'HEARTBEAT_URL',
      'NODE_ENV',
      'PORT',
      'R2_ACCOUNT_ID',
      'REVIEWER_CODE',
      'REVIEWER_EMAIL',
      'SERVER_URL',
      'TRUST_ANY_EXTENSION_ORIGIN',
      'TRUST_PROXY_HEADER',
    ]
    for (const name of names) {
      const value = 'leaked @value'
      const load = () => loadConfig({ AUTH_SECRET: 'a'.repeat(32), [name]: value })
      expect(load).toThrow(name)
      expect(load).not.toThrow(value)
    }
    for (const name of ['MAIL_FROM', 'MAIL_REPLY_TO', 'RESEND_API_KEY']) {
      expect(() => loadConfig({ AUTH_SECRET: 'a'.repeat(32), [name]: '' })).toThrow(name)
    }
  })
})
