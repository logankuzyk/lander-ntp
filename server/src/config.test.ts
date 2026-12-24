import { readFileSync } from 'node:fs'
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
      REVIEWER_PAID_EMAIL: ' Reviewer-Paid@Example.com ',
      TRUST_PROXY_HEADER: 'cf-connecting-ip',
    })

    expect(config.resendApiKey).toBe('test-only-mail-key')
    expect(config.mailFrom).toBe('Lander <sign-in@example.com>')
    expect(config.mailReplyTo).toBe('privacy@example.com')
    expect(config.reviewerCode).toBe('482931')
    expect(config.reviewerEmail).toBe('reviewer@example.com')
    expect(config.reviewerPaidEmail).toBe('reviewer-paid@example.com')
    expect(config.trustProxyHeader).toBe('cf-connecting-ip')
    expect(loadConfig({ AUTH_SECRET: 'a'.repeat(32) })).toMatchObject({
      mailFrom: undefined,
      mailReplyTo: undefined,
      resendApiKey: undefined,
      reviewerCode: undefined,
      reviewerEmail: undefined,
      reviewerPaidEmail: undefined,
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

  it('needs the other reviewer settings for the paid reviewer, and another address', () => {
    const load = (reviewer: Record<string, string>) => () =>
      loadConfig({ AUTH_SECRET: 'a'.repeat(32), ...reviewer })
    const alone = load({ REVIEWER_PAID_EMAIL: 'paid@example.com' })
    expect(alone).toThrow('REVIEWER_PAID_EMAIL needs REVIEWER_EMAIL and REVIEWER_CODE')
    expect(alone).not.toThrow('paid@example.com')

    const same = load({
      REVIEWER_CODE: '482931',
      REVIEWER_EMAIL: 'same@example.com',
      REVIEWER_PAID_EMAIL: 'Same@Example.com',
    })
    expect(same).toThrow('REVIEWER_PAID_EMAIL must be another address than REVIEWER_EMAIL')
    expect(same).not.toThrow(/same@example|482931/i)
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
      'REVIEWER_PAID_EMAIL',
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

  describe('for billing', () => {
    // Made up, and shaped like no real key.
    const key = 'sk_test_made_up'
    const base = { AUTH_SECRET: 'a'.repeat(32) }
    const prices = {
      STRIPE_PRICE_MONTHLY: 'price_made_up_monthly',
      STRIPE_PRICE_YEARLY: 'price_made_up_yearly',
    }
    const secret = 'whsec_made_up'
    const stripe = {
      ...base,
      ...prices,
      STRIPE_MODE: 'test',
      STRIPE_SECRET_KEY: key,
      STRIPE_WEBHOOK_SECRET: secret,
    }
    const names = [
      'CHECKOUT_TAX_MODE',
      'FAKE_STRIPE',
      'SELLING_ENABLED',
      'STRIPE_MODE',
      'STRIPE_PRICE_MONTHLY',
      'STRIPE_PRICE_YEARLY',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
    ]
    const nothingSold = {
      checkoutTaxMode: 'managed_payments',
      fakeStripe: false,
      prices: undefined,
      secretKey: undefined,
      sellingEnabled: false,
      stripeMode: 'live',
    }

    it('sells nothing when nothing is set, or is set to nothing', () => {
      expect(loadConfig(base).billing).toEqual(nothingSold)
      const blank = Object.fromEntries(names.map((name) => [name, '']))
      expect(loadConfig({ ...production, ...blank }).billing).toEqual(nothingSold)
    })

    it('reads each setting', () => {
      expect(
        loadConfig({
          ...stripe,
          CHECKOUT_TAX_MODE: 'stripe_tax',
          SELLING_ENABLED: 'true',
          STRIPE_WEBHOOK_SECRET: secret,
        }).billing,
      ).toEqual({
        checkoutTaxMode: 'stripe_tax',
        fakeStripe: false,
        prices: { monthly: 'price_made_up_monthly', yearly: 'price_made_up_yearly' },
        secretKey: key,
        sellingEnabled: true,
        stripeMode: 'test',
        webhookSecret: secret,
      })
    })

    it('has prices and a webhook secret of its own with the fake Stripe', () => {
      const { billing } = loadConfig({
        ...base,
        FAKE_STRIPE: 'true',
      })
      expect(billing?.webhookSecret).toBe('whsec_fake')
      expect(billing?.fakeStripe).toBe(true)
      expect(billing?.secretKey).toBeUndefined()
      expect(Object.keys(billing?.prices ?? {}).sort()).toEqual(['monthly', 'yearly'])
    })

    it.each([
      ['sk_test_made_up', 'test', true],
      ['rk_test_made_up', 'test', true],
      ['sk_live_made_up', 'live', true],
      ['rk_live_made_up', 'live', true],
      ['sk_test_made_up', 'live', false],
      ['rk_test_made_up', '', false],
      ['sk_live_made_up', 'test', false],
      ['rk_live_made_up', 'test', false],
      ['pk_test_made_up', 'test', false],
      ['made_up_sk_test_', 'test', false],
    ])('with the key %s in mode "%s", starts: %s', (madeUp, mode, starts) => {
      const load = () =>
        loadConfig({ ...stripe, STRIPE_MODE: mode, STRIPE_SECRET_KEY: madeUp }).billing?.secretKey
      if (starts) {
        expect(load()).toBe(madeUp)
      } else {
        expect(load).toThrow(/STRIPE_SECRET_KEY.*STRIPE_MODE/)
        expect(load).not.toThrow(madeUp)
      }
    })

    it.each<[string, Record<string, string | undefined>, RegExp]>([
      ['a key alone', { ...base, STRIPE_SECRET_KEY: key }, /set together/],
      ['no key', { ...stripe, STRIPE_SECRET_KEY: undefined }, /set together/],
      ['no monthly price', { ...stripe, STRIPE_PRICE_MONTHLY: '' }, /set together/],
      ['no webhook secret', { ...stripe, STRIPE_WEBHOOK_SECRET: '' }, /set together/],
      ['no yearly price', { ...stripe, STRIPE_PRICE_YEARLY: ' ' }, /set together/],
      ['selling, without Stripe', { ...base, SELLING_ENABLED: 'true' }, /SELLING_ENABLED needs/],
      [
        'selling, with the fake',
        { ...base, FAKE_STRIPE: 'true', SELLING_ENABLED: 'true' },
        /SELLING_ENABLED needs/,
      ],
      [
        'a test key in production, with the mode left out',
        { ...production, ...prices, STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: secret },
        /STRIPE_SECRET_KEY.*STRIPE_MODE/,
      ],
      ['test mode in production', { ...production, STRIPE_MODE: 'test' }, /STRIPE_MODE/],
      [
        'test mode in production, with a key',
        { ...stripe, ...production },
        /STRIPE_MODE.*production/,
      ],
      ['the fake in production', { ...production, FAKE_STRIPE: 'true' }, /FAKE_STRIPE.*production/],
      ['the fake beside a key', { ...stripe, FAKE_STRIPE: 'true' }, /FAKE_STRIPE.*KEY/],
      [
        'a webhook secret that is something else',
        { ...stripe, STRIPE_WEBHOOK_SECRET: key },
        /STRIPE_WEBHOOK_SECRET is not/,
      ],
    ])('refuses %s', (_name, environment, message) => {
      const load = () => loadConfig(environment)
      expect(load).toThrow(message)
      for (const secret of [key, ...Object.values(prices)]) expect(load).not.toThrow(secret)
    })

    it.each(['CHECKOUT_TAX_MODE', 'FAKE_STRIPE', 'SELLING_ENABLED', 'STRIPE_MODE'])(
      'names %s when it is not one of its values, and not what it was',
      (name) => {
        const load = () => loadConfig({ ...base, [name]: 'leaked' })
        expect(load).toThrow(name)
        expect(load).not.toThrow('leaked')
      },
    )

    it('is in the example, with no value, and in the README', () => {
      const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n')
      const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
      for (const name of names) {
        expect(example).toContain(`${name}=`)
        expect(readme).toContain(`\`${name}\``)
      }
    })
  })

  describe('for Google', () => {
    const base = { AUTH_SECRET: 'a'.repeat(32) }
    // Made up.
    const google = {
      GOOGLE_CLIENT_ID: 'made-up.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'made-up-secret',
      TOKEN_ENCRYPTION_KEY: '0a'.repeat(32),
    }

    it('is off when nothing is set, or is set to nothing', () => {
      expect(loadConfig(base).google).toBeUndefined()
      const blank = Object.fromEntries(Object.keys(google).map((name) => [name, '']))
      expect(loadConfig({ ...base, ...blank }).google).toBeUndefined()
    })

    it('has the client and the keys, the newest first', () => {
      const TOKEN_ENCRYPTION_KEY = `${'0B'.repeat(32)}, ${google.TOKEN_ENCRYPTION_KEY}`
      expect(loadConfig({ ...base, ...google, TOKEN_ENCRYPTION_KEY }).google).toEqual({
        clientId: google.GOOGLE_CLIENT_ID,
        clientSecret: google.GOOGLE_CLIENT_SECRET,
        tokenKeys: [Buffer.alloc(32, 0x0b), Buffer.alloc(32, 0x0a)],
      })
    })

    it.each<[string, Record<string, string>, RegExp]>([
      ['no client', { GOOGLE_CLIENT_ID: '' }, /set together/],
      ['no secret', { GOOGLE_CLIENT_SECRET: ' ' }, /set together/],
      ['no key', { TOKEN_ENCRYPTION_KEY: '' }, /set together/],
      ['a client of another kind', { GOOGLE_CLIENT_ID: 'made-up' }, /GOOGLE_CLIENT_ID/],
      ['a key that is too short', { TOKEN_ENCRYPTION_KEY: '0a'.repeat(31) }, /64 hex/],
      ['a second key that is none', { TOKEN_ENCRYPTION_KEY: `${'0a'.repeat(32)},made-up` }, /64/],
    ])('refuses %s, and does not repeat what is set', (_name, over, message) => {
      const load = () => loadConfig({ ...base, ...google, ...over })
      expect(load).toThrow(message)
      expect(load).not.toThrow(/made-up|0a0a/)
    })

    it('is in the example, with no value, and in the README', () => {
      const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n')
      const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
      for (const name of Object.keys(google)) {
        expect(example).toContain(`${name}=`)
        expect(readme).toContain(`\`${name}\``)
      }
    })
  })

  describe('for own photos', () => {
    const base = { AUTH_SECRET: 'a'.repeat(32) }
    // Made up.
    const backups = {
      R2_ACCESS_KEY_ID: 'made-up-key-1',
      R2_ACCOUNT_ID: 'made-up-account',
      R2_BUCKET: 'made-up-backups',
      R2_SECRET_ACCESS_KEY: 'made-up-secret-1',
    }
    const photos = {
      PHOTOS_R2_ACCESS_KEY_ID: 'made-up-key-2',
      PHOTOS_R2_BUCKET: 'made-up-photos',
      PHOTOS_R2_SECRET_ACCESS_KEY: 'made-up-secret-2',
    }
    const names = [...Object.keys(photos), 'PHOTOS_DIR', 'PHOTOS_TOTAL_GB']

    it('keeps them in a directory in development, and stops at 10 GB', () => {
      expect(loadConfig(base).photos).toEqual({
        directory: expect.stringMatching(/\/server\/data\/photos$/),
        totalBytes: 10_000_000_000,
      })
      expect(
        loadConfig({ ...base, PHOTOS_DIR: '/tmp/made-up', PHOTOS_TOTAL_GB: '2.5' }).photos,
      ).toEqual({ directory: '/tmp/made-up', totalBytes: 2_500_000_000 })
    })

    it('is off in production without the bucket, whatever the directory', () => {
      const blank = Object.fromEntries(Object.keys(photos).map((name) => [name, '']))
      for (const more of [{}, blank, backups, { PHOTOS_DIR: '/data/photos' }]) {
        expect(loadConfig({ ...production, ...more }).photos).toBeUndefined()
      }
    })

    it('has a bucket and a key of its own, of the same R2 account', () => {
      const { photos: read, r2 } = loadConfig({ ...production, ...backups, ...photos })
      expect(read).toEqual({
        r2: {
          accessKeyId: 'made-up-key-2',
          accountId: 'made-up-account',
          bucket: 'made-up-photos',
          secretAccessKey: 'made-up-secret-2',
        },
        totalBytes: 10_000_000_000,
      })
      expect(r2?.bucket).toBe('made-up-backups')
    })

    it.each<[string, Record<string, string>, RegExp]>([
      ['no bucket', { PHOTOS_R2_BUCKET: '' }, /set together/],
      ['no key', { PHOTOS_R2_ACCESS_KEY_ID: '' }, /set together/],
      ['no secret', { PHOTOS_R2_SECRET_ACCESS_KEY: ' ' }, /set together/],
      ['the bucket of the backups', { PHOTOS_R2_BUCKET: 'made-up-backups' }, /must be others/],
      ['the key of the backups', { PHOTOS_R2_ACCESS_KEY_ID: 'made-up-key-1' }, /must be others/],
      ['a total that is no number', { PHOTOS_TOTAL_GB: 'made-up' }, /PHOTOS_TOTAL_GB/],
      ['a total below nothing', { PHOTOS_TOTAL_GB: '-1' }, /PHOTOS_TOTAL_GB/],
    ])('refuses %s, and does not repeat what is set', (_name, over, message) => {
      const load = () => loadConfig({ ...production, ...backups, ...photos, ...over })
      expect(load).toThrow(message)
      expect(load).not.toThrow(/made-up/)
    })

    it('refuses the bucket with no account, and the directory of the backups', () => {
      expect(() => loadConfig({ ...base, ...photos })).toThrow(/need R2_ACCOUNT_ID/)
      expect(() =>
        loadConfig({ ...base, OBJECT_STORE_DIR: 'data/x', PHOTOS_DIR: './data/x/' }),
      ).toThrow(/PHOTOS_DIR must not be/)
    })

    it('is in the example and in the README', () => {
      const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
      const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
      for (const name of names) {
        expect(example).toMatch(new RegExp(`^${name}=`, 'm'))
        expect(readme).toContain(`\`${name}\``)
      }
    })
  })
})
