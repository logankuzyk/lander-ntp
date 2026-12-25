import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { PHOTO_MAX_BYTES, PLANS, REFUND_DAYS } from '@/billing/shared/plans.js'

import { createApp } from './app.js'
import { loadConfig } from './config.js'
import { googleScopes } from './googleGateway.js'
import { callbackPath } from './googleRoutes.js'
import { photosPath } from './photoRoutes.js'
import { megapixelLimits } from './sharpImages.js'
import { createStripeAdapter, STRIPE_API_VERSION } from './stripeGateway.js'

const serverDirectory = resolve(import.meta.dirname, '..')
const scriptPath = join(serverDirectory, 'ops/plus.sh')
const script = readFileSync(scriptPath, 'utf8')
const stages = script.slice(script.indexOf('# ── The stages'))
const read = (path: string) => readFileSync(join(serverDirectory, path), 'utf8')
const temporaryDirectories: string[] = []

const names = [
  'stripe_account',
  'stripe_product',
  'stripe_portal',
  'stripe_retries',
  'stripe_sandbox',
  'server_update',
  'photos_bucket',
  'photos_server',
  'google_project',
  'google_server',
  'checks',
  'live_stripe',
  'live_purchase',
  'selling',
]
const stageOf = (name: string) => names.indexOf(name) + 1

const stripeSettings = [
  'STRIPE_SECRET_KEY',
  'STRIPE_PRICE_MONTHLY',
  'STRIPE_PRICE_YEARLY',
  'STRIPE_WEBHOOK_SECRET',
]
const photoSettings = ['PHOTOS_R2_BUCKET', 'PHOTOS_R2_ACCESS_KEY_ID', 'PHOTOS_R2_SECRET_ACCESS_KEY']
const googleSettings = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TOKEN_ENCRYPTION_KEY']
const serverSettings = ['R2_ACCOUNT_ID', ...photoSettings, ...googleSettings, ...stripeSettings]

// What the owner types at each stage when everything is right. An empty line is Enter.
const answers: Record<string, string[]> = {
  checks: [],
  google_project: ['', '', '', '', '', '', 'y'],
  google_server: [''],
  live_purchase: ['person@example.com', '', 'y', 'y', 'y'],
  live_stripe: ['y', 'y', '', '', '', '', 'y', '', 'y', 'y', ''],
  photos_bucket: ['y'],
  photos_server: ['y', 'y', '', 'y'],
  selling: ['y', 'y', 'y', 'y', 'y', 'y', '', 'y', '', 'y', '', 'y', ''],
  server_update: ['n', '', ''],
  stripe_account: ['y', '', '', 'y'],
  stripe_portal: ['y'],
  stripe_product: ['y'],
  stripe_retries: ['y'],
  stripe_sandbox: ['', 'y'],
}
const savedAnswers = "SERVER_IPV4='203.0.113.10'\n"

const paidBlock = (chrome: unknown, edge: unknown, firefox: unknown) =>
  JSON.stringify({ paid: { chrome, edge, firefox }, photos: [], version: 1 }, null, 2)

// Each stands in for a tool: it notes its arguments, then answers for the thing it was asked. The
// server's answers are its own, of `serverAnswers`. A name in FAKE_BAD is wrong the first time, and
// one in FAKE_ALWAYS_BAD every time. `ssh` runs what it is given here, with the fake `docker`.
const fakeTools: Record<string, string> = {
  curl: `answer() { cat "$FAKE_DIR/answers/$1"; }
turn() {
  echo >> "$FAKE_DIR/turns-$1"
  if [ "$(wc -l < "$FAKE_DIR/turns-$1")" -le "$FAKE_SELLING_AFTER" ]; then answer "$1-off"; else answer "$1-on"; fi
}
case "$*" in
  */health*) if bad health; then printf 'not-healthy'; else printf '{"ok":true}'; fi ;;
  */pricing*) if bad pages; then printf '{"error":"not_found"}\\n404'; else turn pricing; printf '\\n200'; fi ;;
  */terms*) turn terms; printf '\\n200' ;;
  */thanks*) answer thanks; printf '\\n200' ;;
  */privacy*) answer privacy; printf '\\n200' ;;
  */v1/stripe/webhook*)
    if bad event; then printf '<html>challenge</html> 403'
    elif [ -n "$FAKE_NO_STRIPE" ]; then answer event-without; printf ' 503'
    else answer event; printf ' 400'; fi ;;
  */v1/photos*)
    for argument in "$@"; do case "$argument" in @*) wc -c < "\${argument#@}" >> "$FAKE_DIR/upload.log" ;; esac; done
    if bad upload; then printf '<html>413 Request Entity Too Large</html> 413'; else answer upload; printf ' 401'; fi ;;
  */new-tab/photos.json*)
    echo >> "$FAKE_DIR/turns-list"
    if [ "$(wc -l < "$FAKE_DIR/turns-list")" -le "$FAKE_STORES_AFTER" ]; then answer list-off
    elif [ -n "$FAKE_PAID" ]; then printf '%s' "$FAKE_PAID"
    else answer list-on; fi ;;
  *) echo "$*" >> "$FAKE_DIR/unexpected.log"; exit 6 ;;
esac`,
  docker: `case "$*" in
  'compose exec -T server sh -c '*)
    shift 6
    if bad stray; then echo 'STRIPE_SECRET_KEY=LEAK'; fi
    env -i PATH="$PATH" $(cat "$FAKE_DIR/container.env") sh -c "$1" ;;
  'compose ps -q server') echo container ;;
  inspect*container) if bad container; then echo '268435456 healthy'; elif bad starting; then echo '1073741824 starting'; else echo '1073741824 healthy'; fi ;;
  *) echo "$*" >> "$FAKE_DIR/unexpected.log"; exit 64 ;;
esac`,
  git: '',
  node: '',
  npm: '',
  scp: '',
  ssh: `if bad ssh; then exit 255; fi
[ "$1" = -n ] || cat > /dev/null
for command in "$@"; do :; done
case "$command" in
  *MemAvailable*) if bad memory; then echo 412; else echo 2900; fi ;;
  *) sh -c "$(printf '%s' "$command" | sed 's|^cd /home/debian/lander && ||')" ;;
esac`,
  stripe: '',
  wslview: '',
}

/** What the server says, by the server itself. */
const serverAnswers: Record<string, string> = {}

async function askServer(options: { hasStripe?: boolean; isSelling?: boolean } = {}) {
  const { hasStripe = true, isSelling = false } = options
  const db = new DatabaseSync(':memory:')
  const app = await createApp({
    clock: { now: () => new Date() },
    config: {
      authSecret: 'a'.repeat(32),
      billing: {
        checkoutTaxMode: 'managed_payments',
        fakeStripe: false,
        sellingEnabled: isSelling,
        stripeMode: 'live',
        ...(hasStripe
          ? { prices: { monthly: 'price_1', yearly: 'price_2' }, webhookSecret: 'whsec_test' }
          : {}),
      },
      databasePath: ':memory:',
      nodeEnv: 'test',
      port: 3000,
      serverUrl: 'https://lander.logankuzyk.com',
      trustAnyExtensionOrigin: false,
      trustedExtensionIds: [],
    },
    db,
    getClientAddress: () => '198.51.100.1',
    mailer: { send: async () => undefined },
    objectStore: {
      delete: async () => undefined,
      get: async () => undefined,
      list: async () => [],
      put: async () => undefined,
    },
    ...(hasStripe
      ? { stripe: createStripeAdapter('sk_test_none', { webhookSecret: 'whsec_test' }) }
      : {}),
  })
  return async (path: string, status: number, init?: RequestInit) => {
    const response = await app.request(path, init)
    expect(response.status, path).toBe(status)
    return response.text()
  }
}

beforeAll(async () => {
  const event = { body: '{}', method: 'POST' }
  const webhookPath = script.match(/^WEBHOOK_PATH='(.*)'$/m)?.[1] ?? ''
  const off = await askServer()
  const on = await askServer({ isSelling: true })
  const without = await askServer({ hasStripe: false })
  Object.assign(serverAnswers, {
    event: await off(webhookPath, 400, event),
    'event-without': await without(webhookPath, 503, event),
    'list-off': paidBlock(false, false, false),
    'list-on': paidBlock(true, true, true),
    'pricing-off': await off('/pricing', 200),
    'pricing-on': await on('/pricing', 200),
    privacy: await off('/privacy', 200),
    'terms-off': await off('/terms', 200),
    'terms-on': await on('/terms', 200),
    thanks: await off('/thanks', 200),
    // As with own photos off, and longer than any other body may be.
    upload: await off(photosPath, 401, { body: new Uint8Array(20 * 1024), method: 'PUT' }),
  })
})

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

type Options = {
  alwaysBad?: string
  args?: string[]
  bad?: string
  /** Changes the server's code that the script reads. */
  code?: (code: string) => string
  input?: string[]
  /** The settings that neither the running server nor the .env on this computer has. */
  missing?: string[]
  noStripe?: boolean
  paid?: string
  saved?: string
  /** How often each page still says that selling is off. */
  sellingAfter?: number
  /** How often the photo list still says that every store is off. */
  storesAfter?: number
}

/** Runs the script in a copy of what it needs of the server's directory. */
function runScript(options: Options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'lander-plus-'))
  temporaryDirectories.push(home)
  const copy = join(home, 'server')
  for (const path of ['ops/plus.sh', 'ops/stand-up.sh', 'src/googleGateway.ts']) {
    cpSync(join(serverDirectory, path), join(copy, path))
  }
  const change = options.code ?? ((code: string) => code)
  writeFileSync(join(copy, 'src/stripeGateway.ts'), change(read('src/stripeGateway.ts')))
  const settings = (all: string[]) =>
    all.map((name) => `${name}=${options.missing?.includes(name) ? '' : `LEAK-${name}`}\n`).join('')
  writeFileSync(join(copy, '.env'), settings(['AUTH_SECRET', 'STRIPE_MODE', ...stripeSettings]))
  writeFileSync(join(home, 'container.env'), settings(serverSettings))

  mkdirSync(join(home, 'answers'))
  for (const [name, answer] of Object.entries(serverAnswers)) {
    writeFileSync(join(home, 'answers', name), answer)
  }
  mkdirSync(join(home, 'bin'))
  for (const [tool, body] of Object.entries(fakeTools)) {
    const path = join(home, 'bin', tool)
    writeFileSync(
      path,
      `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_DIR/${tool}.log"
bad() {
  [ "$FAKE_ALWAYS_BAD" = "$1" ] && return 0
  [ "$FAKE_BAD" = "$1" ] && [ ! -e "$FAKE_DIR/was-bad" ] && touch "$FAKE_DIR/was-bad"
}
${body}
`,
    )
    chmodSync(path, 0o755)
  }
  const answersPath = join(home, '.lander-plus')
  if (options.saved !== undefined) writeFileSync(answersPath, options.saved)
  const result = spawnSync('bash', [join(copy, 'ops/plus.sh'), ...(options.args ?? [])], {
    encoding: 'utf8',
    env: {
      FAKE_ALWAYS_BAD: options.alwaysBad ?? '',
      FAKE_BAD: options.bad ?? '',
      FAKE_DIR: home,
      FAKE_NO_STRIPE: options.noStripe ? '1' : '',
      FAKE_PAID: options.paid ?? '',
      FAKE_SELLING_AFTER: String(options.sellingAfter ?? 1000),
      FAKE_STORES_AFTER: String(options.storesAfter ?? 3),
      HOME: home,
      PATH: `${join(home, 'bin')}:${process.env.PATH}`,
    },
    input: (options.input ?? []).join('\n') + '\n',
    timeout: 20_000,
  })
  const log = (tool: string) => {
    const path = join(home, `${tool}.log`)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
  expect(log('unexpected')).toBe('')
  expect(result.signal).toBeNull()
  return {
    all: result.stdout + result.stderr,
    log,
    output: result.stdout,
    savedAnswers: existsSync(answersPath) ? readFileSync(answersPath, 'utf8') : undefined,
    status: result.status,
  }
}

/** Runs one stage. The next one then stops, as it has no answers. */
function runStage(name: string, options: Options = {}) {
  return runScript({
    args: ['--from', String(stageOf(name))],
    input: ['', ...(answers[name] ?? [])],
    saved: savedAnswers,
    ...(name === 'selling' ? { sellingAfter: 1 } : {}),
    ...options,
  })
}

const isPassed = (name: string, output: string) =>
  name === 'selling'
    ? output.includes('Setup complete')
    : output.includes(`Stage ${stageOf(name) + 1}/14`)

function runAll() {
  const input = [
    '',
    ...names.flatMap((name) =>
      // The address of the VPS is asked for once, the first time it is needed.
      name === 'server_update' ? ['203.0.113.10', ...answers[name]!] : answers[name]!,
    ),
  ]
  return runScript({ input, sellingAfter: 7 })
}

/** The commands a run printed, each with the line below it. */
const commandsIn = (output: string) =>
  [...output.matchAll(/^ {4}(?:VPS|laptop) \$ (.*)\n(.*)$/gm)].map(
    ([, command = '', below = '']) => ({ below: below.trim(), command }),
  )

const hasShellcheck = spawnSync('shellcheck', ['--version']).status === 0

// Many of them run the script more than once.
describe('the guide to turning Lander Plus on', { timeout: 30_000 }, () => {
  it('parses', () => {
    expect(() => execFileSync('bash', ['-n', scriptPath])).not.toThrow()
  })

  it.skipIf(!hasShellcheck)('passes shellcheck', () => {
    const { stdout } = spawnSync('shellcheck', ['-x', '-P', 'ops', 'ops/plus.sh'], {
      cwd: serverDirectory,
      encoding: 'utf8',
    })
    expect(stdout).toBe('')
  })

  it('lists its stages, the sandbox first and the sale last', () => {
    const list = execFileSync('bash', [scriptPath, '--list'], { encoding: 'utf8' })

    expect(
      list
        .trim()
        .split('\n')
        .map((line) => line.trim().split(/\s+/)),
    ).toEqual(names.map((name, index) => [String(index + 1), name]))
  })

  it('goes through all of them, reads alone, and shows no value of a setting', () => {
    const { all, log, output, savedAnswers: left, status } = runAll()

    expect(status).toBe(0)
    expect(output).toContain('Stage 14/14')
    expect(output).toContain('On sale: chrome edge firefox.')
    expect(output).toContain('Setup complete')
    expect(left).toBeUndefined()
    expect(all).not.toContain('LEAK')

    for (const tool of ['git', 'node', 'npm', 'scp', 'stripe']) expect(log(tool)).toBe('')
    const onVps = new Set(
      log('ssh')
        .trim()
        .split('\n')
        .map((line) => line.split(' && ')[1]),
    )
    expect(onVps.size).toBeGreaterThan(4)
    for (const command of onVps) {
      expect(command).toMatch(
        /^(docker inspect --format|docker compose exec -T server sh -c 'for name in|awk '\/\^MemAvailable)/,
      )
    }
    const addresses = new Set(log('curl').match(/https?:\/\/[^/ ]+/g))
    expect([...addresses].sort()).toEqual([
      'https://lander.logankuzyk.com',
      'https://logankuzyk.com',
    ])
  })

  it('never asks for a secret', () => {
    expect(stages).not.toMatch(/\bask_secret\b|\bset_secret\b/)
    const asked = [...script.matchAll(/^\s*(?:ask|recall) (\w+)/gm)].map(([, name]) => name)
    expect(asked).toEqual(['BUYER_EMAIL'])
    expect(stages).toContain('recall_server_ipv4')
  })

  it('says of every command that it is for the owner, and whether it changes something', () => {
    expect(stages).not.toMatch(/^\s*on_(vps|laptop) /m)
    const commands = commandsIn(runAll().output)

    expect(commands.length).toBeGreaterThan(30)
    for (const { below, command } of commands) {
      expect(below, command).toMatch(/^Run it yourself\. It (changes|only reads): ./)
      if (
        /up -d|\bpull\b|nano|sed -i|mark-preview|reconcile|scp|\bcp\b|reload|npm ci|git checkout|login|listen --events|>>/.test(
          command,
        )
      ) {
        expect(below, command).toContain('It changes:')
      }
    }
  })

  it.each<[string, string[], string[]]>([
    [
      'stripe_account',
      ['BOT-143', 'BOT-148', 'BOT-156'],
      ['support@logankuzyk.com', 'https://dashboard.stripe.com/settings/managed-payments'],
    ],
    [
      'stripe_product',
      ['BOT-144'],
      ['Sandboxes', 'txcd_10103100', 'Eligible for Managed Payments'],
    ],
    [
      'stripe_portal',
      ['BOT-145'],
      ['at the end of the billing period', 'Pause subscriptions: off', '/terms', '/thanks'],
    ],
    [
      'stripe_retries',
      ['BOT-146'],
      ['8 tries within 2 weeks', 'Cancel the subscription', 'expiring cards'],
    ],
    [
      'stripe_sandbox',
      ['BOT-147', 'BOT-141'],
      ['STRIPE_MODE=test', 'stripe listen --events', 'node --env-file=.env dist/billingCheck.js'],
    ],
    [
      'server_update',
      ['BOT-151'],
      ['lander-ntp-server:phase-5|', 'mem_limit: 1g', '2900 MB of memory free'],
    ],
    ['photos_bucket', ['BOT-151'], ['a second bucket', 'private', 'no lifecycle rule', '10 GB']],
    [
      'photos_server',
      ['BOT-151'],
      ['client_max_body_size 25m;', 'photo-check', 'mountain.webp', '60 megapixels'],
    ],
    [
      'google_project',
      ['BOT-150'],
      [
        'Google Calendar API',
        'Never Personal',
        'test users',
        'https://lander.logankuzyk.com/privacy',
      ],
    ],
    [
      'google_server',
      ['BOT-150', 'BOT-273'],
      ['openssl rand -hex 32', 'a video of the whole flow', 'The sale waits for this approval'],
    ],
    ['checks', ['BOT-147', 'BOT-150', 'BOT-151'], ['says that selling is off']],
    ['live_stripe', ['BOT-147', 'BOT-141'], ['npm run billing-check', 'Mode: live', 'Snapshot']],
    [
      'live_purchase',
      ['BOT-154'],
      [
        'mark-preview -- person@example.com',
        'This charges you',
        'refund all of it',
        'unmark-preview',
      ],
    ],
    [
      'selling',
      ['BOT-155', 'BOT-152', 'BOT-273', 'BOT-149', 'BOT-156'],
      ['SELLING_ENABLED=true', 'tick chrome', 'tick edge', 'tick firefox', 'To stop'],
    ],
  ])('covers %s, for %j', (name, tickets, expected) => {
    const { all, output } = runStage(name)

    for (const text of [...tickets, ...expected]) expect(output).toContain(text)
    expect(output).toContain('Who sees this:')
    expect(isPassed(name, output)).toBe(true)
    expect(all).not.toContain('LEAK')
  })

  it('prints the endpoint as the code has it', () => {
    const { output } = runStage('live_stripe')
    const code = read('src/stripeGateway.ts')
    const used = [...code.matchAll(/^ {4}case '([a-z_]+\.[a-z_.]+)':/gm)].map(([, name]) => name)
    const documented = [...read('README.md').matchAll(/^\| `([a-z_]+\.[a-z_.]+)` +\|/gm)]
      .map(([, name]) => name)
      .sort()

    expect(used).toContain('charge.refunded')
    expect(used).toEqual(documented)
    const printed = output.match(/Events, these (\d+) and no others:\n((?: {6}\S+\n)+)/)
    expect(Number(printed?.[1])).toBe(used.length)
    expect(printed?.[2]?.trim().split(/\s+/)).toEqual(used)
    expect(output).toContain(`API version: ${STRIPE_API_VERSION}`)
    expect(output).toContain('https://lander.logankuzyk.com/v1/stripe/webhook')
    expect(runStage('stripe_sandbox').output).toContain(`--events ${used.join(',')} --forward-to`)
  })

  it.each([
    ['live_stripe', 'function readAbout', 'function about'],
    ['live_stripe', 'STRIPE_API_VERSION =', 'STRIPE_VERSION ='],
    ['stripe_sandbox', 'function readAbout', 'function about'],
  ])('stops at %s when it no longer finds %s in the code', (name, from, to) => {
    const { output, status } = runStage(name, { code: (code) => code.replace(from, to) })

    expect(status).toBe(1)
    expect(output).toContain('The code no longer says')
    expect(isPassed(name, output)).toBe(false)
  })

  it('asks for a key that may do what the server does, and no more', () => {
    const calls = [
      ...read('src/stripeGateway.ts').matchAll(
        /stripe\s*\.([\w.]+)\.(cancel|create|list|retrieve)\(/g,
      ),
    ].map(([, resource, verb]) => `${/cancel|create/.test(verb!) ? 'write' : 'read'} ${resource}`)

    // One more here needs its permission in print_key_permissions. Prices come with their product,
    // and an invoice's payments with their PaymentIntent.
    expect([...new Set(calls)].sort()).toEqual([
      'read charges',
      'read disputes',
      'read invoicePayments',
      'read invoices',
      'read prices',
      'read refunds',
      'read subscriptions',
      'write billingPortal.sessions',
      'write checkout.sessions',
      'write subscriptions',
    ])
    expect(script).toContain('Write: Subscriptions, Checkout Sessions, Customer portal\\n')
    expect(script).toContain(
      'Read:  Invoices, Payment Intents, Charges, Refunds, Disputes, Prices, Products\\n',
    )
  })

  it.each([
    ['live_stripe', stripeSettings],
    ['photos_server', photoSettings],
    ['google_server', googleSettings],
  ])('names the settings at %s that the server needs together', (name, settings) => {
    const { output } = runStage(name)
    const printed = output
      .match(/its value:\n((?: {4}[A-Z0-9_]+\n)+)/)?.[1]
      ?.trim()
      .split(/\s+/)
    expect(printed).toEqual(settings)

    const values: Record<string, string> = {
      GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com',
      STRIPE_SECRET_KEY: 'rk_live_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      TOKEN_ENCRYPTION_KEY: '0'.repeat(64),
    }
    const load = (some: string[]) =>
      loadConfig({
        AUTH_SECRET: 'a'.repeat(32),
        MAIL_FROM: 'a@example.com',
        MAIL_REPLY_TO: 'a@example.com',
        NODE_ENV: 'production',
        R2_ACCESS_KEY_ID: 'x',
        R2_ACCOUNT_ID: 'x',
        R2_BUCKET: 'x',
        R2_SECRET_ACCESS_KEY: 'x',
        RESEND_API_KEY: 'x',
        ...Object.fromEntries(some.map((one) => [one, values[one] ?? `value of ${one}`])),
      })
    expect(() => load(settings)).not.toThrow()
    for (const left of settings) {
      expect(() => load(settings.filter((one) => one !== left)), left).toThrow('set together')
    }
    for (const one of settings) expect(read('.env.example')).toContain(`# ${one}=`)
  })

  it('says the prices, limits, paths and addresses that the code has', () => {
    const { output } = runAll()

    for (const { price } of Object.values(PLANS)) expect(output).toContain(price)
    expect(read('src/billingCheck.ts')).toMatch(
      /amount: 300, currency: 'usd'[^]*amount: 2400, currency: 'usd'/,
    )
    expect(output).toContain('usd 300 for monthly, usd 2400 for yearly')
    expect(output).toContain(`the promise of ${REFUND_DAYS} days`)

    const { photos } = loadConfig({ AUTH_SECRET: 'a'.repeat(32) })
    expect(output).toContain(`may keep ${photos!.totalBytes / 1e9} GB`)
    expect(output).toContain(`up to ${PHOTO_MAX_BYTES / 1024 / 1024} MB`)
    const { avif, ...others } = megapixelLimits
    expect(new Set(Object.values(others))).toEqual(new Set([60]))
    expect(output).toContain(`may have ${others.jpeg} megapixels, and an AVIF ${avif}.`)
    expect(read('compose.example.yaml')).toContain('mem_limit: 1g')
    expect(script).toContain(`MEMORY_LIMIT_BYTES=${1024 ** 3}`)

    expect(script).toContain(`PHOTOS_PATH='${photosPath}'`)
    expect(output).toContain(`    https://lander.logankuzyk.com${callbackPath}\n`)
    expect(output).toMatch(
      new RegExp(
        `no others\\. Both only read:\\n${googleScopes.map((scope) => ` {4}${scope}\\n`).join('')} {2}•`,
      ),
    )
    expect(script).toContain('POLICY_ADDRESS="$SERVER_ADDRESS/privacy"')
    expect(read('src/pages/pages.ts')).toContain("policyPath = '/privacy'")
    expect(read('../src/account/copy.ts')).toContain('https://lander.logankuzyk.com/privacy')
    expect(read('../src/photos/manifest.ts')).toContain(
      `'https://logankuzyk.com/new-tab/photos.json'`,
    )
    expect(script).toContain('PHOTO_LIST="https://$ROOT_DOMAIN/new-tab/photos.json"')
    expect(
      existsSync(join(serverDirectory, '../.storybook/public/story-photos/mountain.webp')),
    ).toBe(true)
  })

  it('takes the locations for Stripe and photos from the vhost of stand-up.sh, whole', () => {
    const vhost = execFileSync(
      'bash',
      [join(serverDirectory, 'ops/stand-up.sh'), '--print-vhost'],
      {
        encoding: 'utf8',
      },
    )
    const locations = vhost.match(/^ {4}location = \/v1\/[^ ]+ \{\n[^]*?\n {4}\}\n/gm)!
    const { output } = runStage('photos_server')

    expect(locations).toHaveLength(2)
    for (const location of locations) {
      expect(location).toContain('proxy_pass $lander;')
      expect(output).toContain(location)
    }
    // Of the vhost, nothing else.
    expect(output).not.toContain('ssl_certificate')
  })

  it('takes the tag off once phase 5 is on main', () => {
    const { output } = runStage('server_update', { input: ['', 'y', '', ''] })

    expect(output).toContain("s|lander-ntp-server.*|lander-ntp-server|'")
    expect(output).not.toContain(':phase-5')
  })

  it('sends an upload that is longer than Nginx lets through elsewhere', () => {
    expect(Number(runStage('checks').log('upload'))).toBeGreaterThan(16 * 1024)
  })

  it.each([
    ['server_update', 'health'],
    ['server_update', 'container'],
    ['server_update', 'starting'],
    ['server_update', 'pages'],
    ['photos_server', 'upload'],
    ['photos_server', 'ssh'],
    ['google_server', 'ssh'],
    ['checks', 'health'],
    ['checks', 'pages'],
    ['checks', 'event'],
    ['checks', 'upload'],
    ['checks', 'container'],
    ['checks', 'ssh'],
    ['live_stripe', 'event'],
    ['selling', 'health'],
  ])('does not pass %s with a bad %s until it is put right', (name, bad) => {
    const input = ['', ...answers[name]!]
    // The question comes after what was typed for the stage up to the check.
    const at = { photos_server: bad === 'upload' ? 3 : 4, selling: 8, server_update: 4 }[name]
    input.splice(at ?? input.length, 0, 'y')
    const again = runStage(name, { bad, input })
    expect(again.output).toContain('Check again?')
    expect(isPassed(name, again.output)).toBe(true)

    const never = runStage(name, { alwaysBad: bad })
    expect(never.status).toBe(1)
    expect(isPassed(name, never.output)).toBe(false)
  })

  it.each([
    ['stripe_sandbox', ['AUTH_SECRET', ...stripeSettings]],
    ['photos_server', ['R2_ACCOUNT_ID', ...photoSettings]],
    ['google_server', googleSettings],
    ['checks', ['R2_ACCOUNT_ID', ...photoSettings, ...googleSettings]],
    ['live_stripe', stripeSettings],
  ])('does not pass %s without any one of its settings', (name, settings) => {
    for (const setting of settings) {
      const { all, output, status } = runStage(name, { missing: [setting] })
      expect(status, setting).toBe(1)
      expect(output).toMatch(new RegExp(`${setting} +missing`))
      expect(isPassed(name, output)).toBe(false)
      expect(all).not.toContain('LEAK')
    }
  })

  it('shows nothing that the VPS says beside the names', () => {
    const { all, output } = runStage('checks', { alwaysBad: 'stray' })

    expect(output).toMatch(/STRIPE_SECRET_KEY +set/)
    expect(all).not.toContain('LEAK')
  })

  it('takes a server without Stripe at the checks, and not once Stripe is live', () => {
    const checks = runStage('checks', { missing: stripeSettings, noStripe: true })
    expect(checks.output).toContain('as Stripe is not set up here yet')
    expect(checks.output).toMatch(/STRIPE_SECRET_KEY +missing/)
    expect(isPassed('checks', checks.output)).toBe(true)

    const live = runStage('live_stripe', { noStripe: true })
    expect(live.status).toBe(1)
    expect(live.output).toContain('has to be refused for its signature')
  })

  it('tells whether selling is on, and goes no further where it has to be off', () => {
    const checks = runStage('checks', { sellingAfter: 1 })
    expect(checks.output).toContain('/pricing says that selling is on.')
    expect(isPassed('checks', checks.output)).toBe(true)

    for (const name of ['server_update', 'live_stripe', 'live_purchase']) {
      const { output, status } = runStage(name, { sellingAfter: 0 })
      expect(status, name).toBe(1)
      expect(output).toContain('Selling has to be off')
      expect(output).not.toContain('mark-preview')
    }
    const never = runStage('selling', { sellingAfter: 1000 })
    expect(never.status).toBe(1)
    expect(never.output).not.toContain('tick chrome')
  })

  it('warns of too little memory, and goes on only when told to', () => {
    const stopped = runStage('server_update', { alwaysBad: 'memory', input: ['', 'n', '', 'n'] })
    expect(stopped.output).toContain('412 MB of memory free')
    expect(stopped.status).toBe(1)
    expect(stopped.output).not.toContain('docker compose pull')

    const on = runStage('server_update', { alwaysBad: 'memory', input: ['', 'n', '', 'y', ''] })
    expect(isPassed('server_update', on.output)).toBe(true)
  })

  it('has the old vhost put back when the new one fails', () => {
    const refused = runStage('photos_server', { input: ['', 'n'] })
    expect(refused.output).toContain('nothing is live yet')
    expect(refused.output).not.toContain('git pull')

    const { output, status } = runStage('photos_server', { input: ['', 'y', 'n'] })
    expect(status).toBe(1)
    expect(output).toContain('git checkout ORIG_HEAD -- nginx/conf.d/lander.logankuzyk.com.conf')
    expect(output).not.toContain('nano')
  })

  it('does not go on to the sale after a refund that the server did not hear of', () => {
    const { output, status } = runStage('live_purchase', {
      input: ['', 'person@example.com', '', 'y', 'n'],
    })

    expect(status).toBe(1)
    expect(output).toContain('reconcile-stripe -- person@example.com')
    expect(output).toContain('Do not sell yet')
  })

  it.each(['no address', "a@example.com'; rm -rf ~", ''])('takes no %j for an email', (email) => {
    const { output, status } = runStage('live_purchase', { input: ['', email, 'n'] })

    expect(status).toBe(1)
    expect(output).not.toContain('npm run mark-preview')
  })

  it.each([0, 1, 2, 3, 4, 5])('does not start the sale when question %i is answered no', (at) => {
    const input = ['', ...answers.selling!]
    input[at + 1] = 'n'
    const { output, status } = runStage('selling', { input: input.slice(0, at + 2) })

    expect(status).toBe(1)
    expect(output).not.toContain('SELLING_ENABLED=true')
  })

  it.each([
    ['no block', JSON.stringify({ photos: [] })],
    ['a text for a yes', paidBlock('true', false, false)],
    ['a number', paidBlock(false, 1, false)],
    ['a store too few', JSON.stringify({ paid: { chrome: true, edge: true } })],
    ['no answer', ' '],
  ])('does not take a photo list with %s', (_name, paid) => {
    const { output, status } = runStage('selling', { paid, storesAfter: 0 })

    expect(status).toBe(1)
    expect(output).toContain('each a plain true or false')
    expect(output).not.toContain('Step 1')
  })

  it('leaves a store off, waits for the key of another, and needs one of them', () => {
    const start = ['', 'y', 'y', 'y', 'y', 'y', 'y', '']
    const one = runStage('selling', {
      input: [...start, 'n', 'y', '', 'n'],
      paid: paidBlock(false, true, false),
    })
    expect(one.output).toContain('On sale: edge.')
    expect(one.status).toBe(0)

    const wrong = runStage('selling', {
      input: [...start, 'y', ''],
      paid: paidBlock(false, true, false),
    })
    expect(wrong.output).toContain('does not say "chrome": true yet')
    expect(wrong.status).toBe(1)

    const none = runStage('selling', { input: [...start, 'n', 'n', 'n'] })
    expect(none.output).toContain('No store is on')
    expect(none.status).toBe(1)
  })

  it('does not have the server sell while a store is on already', () => {
    const { output, status } = runStage('selling', {
      paid: paidBlock(false, true, false),
      storesAfter: 0,
    })

    expect(status).toBe(1)
    expect(output).toContain('A store is on already')
    expect(output).not.toContain('SELLING_ENABLED=true')
  })

  it('says how to stop the sale, on the running server too', () => {
    const [, stop = ''] = runStage('selling').output.split('To stop,')

    expect(stop).toContain('take SELLING_ENABLED out of .env')
    expect(stop).toContain('docker compose up -d')
    expect(stop).toContain('/pricing says that it is not on sale')
  })

  it('goes on with the stores when the server sells already', () => {
    const { output, status } = runStage('selling', {
      input: ['', 'y', 'y', 'y', 'y', 'y', 'y', 'y', '', 'n', 'n'],
      paid: paidBlock(true, false, false),
      sellingAfter: 0,
      storesAfter: 0,
    })

    expect(status).toBe(0)
    expect(output).toContain('That is done already.')
    expect(output).not.toContain('SELLING_ENABLED=true')
  })

  it('stops a check that never passes, however often it is asked for', () => {
    const { log, output, status } = runStage('checks', {
      alwaysBad: 'health',
      input: ['', ...Array.from({ length: 60 }, () => 'y')],
    })

    expect(status).toBe(1)
    expect(output).toContain('That was try 20.')
    expect(log('curl').match(/health/g)).toHaveLength(20)
  })

  it('stops at a stage, says how to go on, and goes on there', () => {
    const stopped = runScript({ input: ['', ...answers.stripe_account!, 'n'] })
    expect(stopped.status).toBe(1)
    expect(stopped.output).toContain('plus.sh --from 2')
    expect(stopped.savedAnswers).toContain("NEXT_STAGE='2'")

    const resumed = runScript({ input: ['y', '', 'y'], saved: stopped.savedAnswers })
    expect(resumed.output).not.toContain('Stage 1/14')
    expect(resumed.output).toContain('Stage 2/14')
    expect(resumed.output).toContain('Stage 3/14')
  })

  it.each([['--from', '0'], ['--from', '15'], ['--from', 'x'], ['--from'], ['--unknown']])(
    'refuses %s %s',
    (...args) => {
      const { output, status } = runScript({ args: args.filter(Boolean) })

      expect(status).toBe(1)
      expect(output).toContain('Usage: plus.sh')
    },
  )
})
