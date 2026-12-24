import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as v from 'valibot'

import type { PlanId } from '@/billing/shared/plans.js'

/** One of a few words. A name with nothing after it, as in `.env.example`, is not set. */
const choice = <const Options extends readonly [string, ...string[]]>(options: Options) =>
  v.pipe(
    v.optional(v.string(), ''),
    v.trim(),
    v.transform((value) => value || options[0]),
    v.picklist(options),
  )

const environmentSchema = v.object({
  AUTH_SECRET: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(32, 'AUTH_SECRET must be at least 32 characters'),
  ),
  CHECKOUT_TAX_MODE: choice(['managed_payments', 'stripe_tax']),
  DATABASE_PATH: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1, 'DATABASE_PATH must not be empty')),
    'data/lander.sqlite',
  ),
  FAKE_STRIPE: choice(['false', 'true']),
  GOOGLE_CLIENT_ID: v.optional(v.pipe(v.string(), v.trim())),
  GOOGLE_CLIENT_SECRET: v.optional(v.pipe(v.string(), v.trim())),
  HEARTBEAT_URL: v.optional(v.pipe(v.string(), v.trim())),
  MAIL_FROM: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
  MAIL_REPLY_TO: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
  NODE_ENV: v.optional(v.picklist(['development', 'production', 'test']), 'development'),
  OBJECT_STORE_DIR: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1, 'OBJECT_STORE_DIR must not be empty')),
    'data/objects',
  ),
  PHOTOS_DIR: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1, 'PHOTOS_DIR must not be empty')),
    'data/photos',
  ),
  PHOTOS_R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.trim())),
  PHOTOS_R2_BUCKET: v.optional(v.pipe(v.string(), v.trim())),
  PHOTOS_R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.trim())),
  PHOTOS_TOTAL_GB: v.pipe(
    v.optional(v.string(), ''),
    v.trim(),
    v.transform((value) => value || '10'),
    v.regex(/^\d+(\.\d+)?$/, 'PHOTOS_TOTAL_GB must be a number'),
  ),
  PORT: v.optional(v.pipe(v.string(), v.regex(/^\d+$/, 'PORT must contain digits only')), '3000'),
  R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.trim())),
  R2_ACCOUNT_ID: v.optional(v.pipe(v.string(), v.trim())),
  R2_BUCKET: v.optional(v.pipe(v.string(), v.trim())),
  R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.trim())),
  RESEND_API_KEY: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1))),
  REVIEWER_CODE: v.optional(
    v.pipe(v.string(), v.regex(/^\d{6}$/, 'REVIEWER_CODE must be six digits')),
  ),
  REVIEWER_EMAIL: v.optional(v.pipe(v.string(), v.trim(), v.email())),
  REVIEWER_PAID_EMAIL: v.optional(v.pipe(v.string(), v.trim(), v.email())),
  SELLING_ENABLED: choice(['false', 'true']),
  SERVER_URL: v.optional(v.pipe(v.string(), v.trim())),
  STRIPE_MODE: choice(['live', 'test']),
  STRIPE_PRICE_MONTHLY: v.optional(v.pipe(v.string(), v.trim())),
  STRIPE_PRICE_YEARLY: v.optional(v.pipe(v.string(), v.trim())),
  STRIPE_SECRET_KEY: v.optional(v.pipe(v.string(), v.trim())),
  STRIPE_WEBHOOK_SECRET: v.optional(v.pipe(v.string(), v.trim())),
  TOKEN_ENCRYPTION_KEY: v.optional(v.pipe(v.string(), v.trim())),
  TRUST_ANY_EXTENSION_ORIGIN: v.optional(v.picklist(['true', 'false']), 'false'),
  TRUST_PROXY_HEADER: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.regex(/^[a-z0-9-]+$/i, 'TRUST_PROXY_HEADER must be a header name'),
    ),
  ),
  TRUSTED_EXTENSION_IDS: v.optional(v.string(), ''),
})

const backupEnvironmentSchema = v.object({
  DATABASE_PATH: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1, 'DATABASE_PATH must not be empty')),
    'data/lander.sqlite',
  ),
  OBJECT_STORE_DIR: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1, 'OBJECT_STORE_DIR must not be empty')),
    'data/objects',
  ),
  R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.trim())),
  R2_ACCOUNT_ID: v.optional(v.pipe(v.string(), v.trim())),
  R2_BUCKET: v.optional(v.pipe(v.string(), v.trim())),
  R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.trim())),
})

// Valibot's own messages repeat the value, which can be an email address or a key. The ones written
// above start with the variable's name and do not.
function describeIssues(issues: v.BaseIssue<unknown>[]): string {
  return issues
    .map((issue) => {
      const name = v.getDotPath(issue) ?? 'A value'
      return issue.message.startsWith(name) ? issue.message : `${name} is not valid`
    })
    .join('; ')
}

const productionServerUrl = 'https://lander.logankuzyk.com'
const chromeStoreExtensionId = 'ocglhjclnhfbgbccffinhioaangigioa'

/** The prices of the fake Stripe, which has no others. */
export const fakePrices: Record<PlanId, string> = {
  monthly: 'price_fake_monthly',
  yearly: 'price_fake_yearly',
}

/** Signs the events of the fake Stripe. */
export const fakeWebhookSecret = 'whsec_fake'

export type BillingConfig = {
  checkoutTaxMode: 'managed_payments' | 'stripe_tax'
  fakeStripe: boolean
  prices?: Record<PlanId, string>
  secretKey?: string
  /** Whether anyone may buy. When it is off, preview accounts still may. */
  sellingEnabled: boolean
  stripeMode: 'live' | 'test'
  /** What Stripe signs its events with. */
  webhookSecret?: string
}

/** Where the files of own photos are, and how much all accounts together may keep there. */
export type PhotosConfig = ({ directory: string } | { r2: NonNullable<ServerConfig['r2']> }) & {
  totalBytes: number
}

/** The OAuth client at Google, and the keys that its tokens are encrypted with, newest first. */
export type GoogleConfig = { clientId: string; clientSecret: string; tokenKeys: Buffer[] }

export type ServerConfig = {
  authSecret: string
  /** Left out, the server sells nothing. */
  billing?: BillingConfig
  databasePath: string
  /** Left out, no Google calendar can be connected. */
  google?: GoogleConfig
  heartbeatUrl?: string
  mailFrom?: string
  mailReplyTo?: string
  nodeEnv: 'development' | 'production' | 'test'
  objectStoreDirectory?: string
  /** Left out, own photos are off. */
  photos?: PhotosConfig
  port: number
  r2?: { accessKeyId: string; accountId: string; bucket: string; secretAccessKey: string }
  resendApiKey?: string
  reviewerCode?: string
  reviewerEmail?: string
  /** The reviewer who has Lander Plus. The same code is for both. */
  reviewerPaidEmail?: string
  serverUrl: string
  trustAnyExtensionOrigin: boolean
  trustedExtensionIds: string[]
  trustProxyHeader?: string
}

export type BackupConfig = {
  databasePath: string
  objectStoreDirectory: string
  r2?: NonNullable<ServerConfig['r2']>
}

export function loadBackupConfig(
  environment: Record<string, string | undefined> = process.env,
): BackupConfig {
  const result = v.safeParse(backupEnvironmentSchema, environment)
  if (!result.success) {
    const message = describeIssues(result.issues)
    throw new Error(`Invalid backup configuration: ${message}`)
  }
  const values = result.output
  const r2Values = [
    values.R2_ACCOUNT_ID,
    values.R2_BUCKET,
    values.R2_ACCESS_KEY_ID,
    values.R2_SECRET_ACCESS_KEY,
  ]
  if (r2Values.some(Boolean) && r2Values.some((value) => !value)) {
    throw new Error(
      'R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set together',
    )
  }
  const serverDirectory = dirname(fileURLToPath(import.meta.url))
  return {
    databasePath:
      values.DATABASE_PATH === ':memory:'
        ? values.DATABASE_PATH
        : resolve(serverDirectory, '..', values.DATABASE_PATH),
    objectStoreDirectory: resolve(serverDirectory, '..', values.OBJECT_STORE_DIR),
    ...(values.R2_ACCOUNT_ID &&
    values.R2_BUCKET &&
    values.R2_ACCESS_KEY_ID &&
    values.R2_SECRET_ACCESS_KEY
      ? {
          r2: {
            accessKeyId: values.R2_ACCESS_KEY_ID,
            accountId: values.R2_ACCOUNT_ID,
            bucket: values.R2_BUCKET,
            secretAccessKey: values.R2_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  }
}

function readServerUrl(value: string, nodeEnv: ServerConfig['nodeEnv']): string {
  const url = URL.canParse(value) ? new URL(value) : undefined
  const protocols = nodeEnv === 'production' ? ['https:'] : ['http:', 'https:']
  if (!url || !protocols.includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error(
      'SERVER_URL must be an address with no path, and use https in production, such as https://lander.example.com',
    )
  }
  return url.origin
}

function readBilling(values: v.InferOutput<typeof environmentSchema>): BillingConfig {
  const {
    STRIPE_MODE: stripeMode,
    STRIPE_PRICE_MONTHLY: monthly,
    STRIPE_PRICE_YEARLY: yearly,
    STRIPE_SECRET_KEY: secretKey,
    STRIPE_WEBHOOK_SECRET: webhookSecret,
  } = values
  const fakeStripe = values.FAKE_STRIPE === 'true'
  const sellingEnabled = values.SELLING_ENABLED === 'true'
  if (values.NODE_ENV === 'production') {
    if (stripeMode !== 'live') throw new Error('STRIPE_MODE must be live in production')
    if (fakeStripe) throw new Error('FAKE_STRIPE is not allowed in production')
  }
  if (fakeStripe && secretKey) {
    throw new Error('FAKE_STRIPE and STRIPE_SECRET_KEY must not be set together')
  }
  // The webhook secret too: without it a preview account would pay, and nobody would hear of it.
  const stripeValues = [secretKey, monthly, yearly, webhookSecret]
  if (stripeValues.some(Boolean) && stripeValues.some((value) => !value)) {
    throw new Error(
      'STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY and STRIPE_WEBHOOK_SECRET must be set together',
    )
  }
  if (secretKey && !['rk', 'sk'].some((kind) => secretKey.startsWith(`${kind}_${stripeMode}_`))) {
    throw new Error('STRIPE_SECRET_KEY is not a secret key of the mode that STRIPE_MODE names')
  }
  if (sellingEnabled && !secretKey) {
    throw new Error(
      'SELLING_ENABLED needs STRIPE_SECRET_KEY, STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY and STRIPE_WEBHOOK_SECRET',
    )
  }
  if (webhookSecret && !webhookSecret.startsWith('whsec_')) {
    throw new Error('STRIPE_WEBHOOK_SECRET is not the signing secret of a webhook endpoint')
  }
  return {
    checkoutTaxMode: values.CHECKOUT_TAX_MODE,
    fakeStripe,
    ...(fakeStripe ? { prices: fakePrices, webhookSecret: fakeWebhookSecret } : {}),
    ...(secretKey && monthly && yearly ? { prices: { monthly, yearly }, secretKey } : {}),
    ...(webhookSecret && !fakeStripe ? { webhookSecret } : {}),
    sellingEnabled,
    stripeMode,
  }
}

function readGoogle(values: v.InferOutput<typeof environmentSchema>): GoogleConfig | undefined {
  const {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    TOKEN_ENCRYPTION_KEY: keys,
  } = values
  if (!clientId && !clientSecret && !keys) return undefined
  if (!clientId || !clientSecret || !keys) {
    throw new Error(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY must be set together',
    )
  }
  if (!clientId.endsWith('.apps.googleusercontent.com')) {
    throw new Error('GOOGLE_CLIENT_ID is not the id of an OAuth client at Google')
  }
  const tokenKeys = keys.split(',').map((key) => {
    if (!/^[0-9a-f]{64}$/i.test(key.trim())) {
      throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hexadecimal digits, or a few such keys')
    }
    return Buffer.from(key.trim(), 'hex')
  })
  return { clientId, clientSecret, tokenKeys }
}

function readPhotos(values: v.InferOutput<typeof environmentSchema>): PhotosConfig | undefined {
  const {
    PHOTOS_R2_ACCESS_KEY_ID: accessKeyId,
    PHOTOS_R2_BUCKET: bucket,
    PHOTOS_R2_SECRET_ACCESS_KEY: secretAccessKey,
    R2_ACCOUNT_ID: accountId,
  } = values
  // As R2 counts them.
  const totalBytes = Number(values.PHOTOS_TOTAL_GB) * 1e9
  if (!accessKeyId && !bucket && !secretAccessKey) {
    // On the server's own disk they would have no second copy, and could fill it.
    if (values.NODE_ENV === 'production') return undefined
    const [directory, backups] = [values.PHOTOS_DIR, values.OBJECT_STORE_DIR].map((path) =>
      resolve(dirname(fileURLToPath(import.meta.url)), '..', path),
    )
    if (directory === backups) throw new Error('PHOTOS_DIR must not be OBJECT_STORE_DIR')
    return { directory: directory!, totalBytes }
  }
  if (!accessKeyId || !bucket || !secretAccessKey || !accountId) {
    throw new Error(
      'PHOTOS_R2_BUCKET, PHOTOS_R2_ACCESS_KEY_ID and PHOTOS_R2_SECRET_ACCESS_KEY must be set together, and need R2_ACCOUNT_ID',
    )
  }
  if (bucket === values.R2_BUCKET || accessKeyId === values.R2_ACCESS_KEY_ID) {
    throw new Error(
      'PHOTOS_R2_BUCKET and PHOTOS_R2_ACCESS_KEY_ID must be others than the R2_BUCKET and R2_ACCESS_KEY_ID of the backups',
    )
  }
  return { r2: { accessKeyId, accountId, bucket, secretAccessKey }, totalBytes }
}

export function loadConfig(
  environment: Record<string, string | undefined> = process.env,
): ServerConfig {
  if (!environment.AUTH_SECRET) throw new Error('AUTH_SECRET is required')
  if (
    environment.NODE_ENV !== undefined &&
    !['development', 'production', 'test'].includes(environment.NODE_ENV)
  ) {
    throw new Error('NODE_ENV must be development, production, or test')
  }

  const result = v.safeParse(environmentSchema, environment)
  if (!result.success) {
    const message = describeIssues(result.issues)
    throw new Error(`Invalid server configuration: ${message}`)
  }

  const values = result.output
  const r2Values = [
    values.R2_ACCOUNT_ID,
    values.R2_BUCKET,
    values.R2_ACCESS_KEY_ID,
    values.R2_SECRET_ACCESS_KEY,
  ]
  if (r2Values.some(Boolean) && r2Values.some((value) => !value)) {
    throw new Error(
      'R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY must be set together',
    )
  }
  if (values.HEARTBEAT_URL) {
    try {
      new URL(values.HEARTBEAT_URL)
    } catch {
      throw new Error('HEARTBEAT_URL must be a URL')
    }
  }
  const port = Number(values.PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535')
  }
  const trustAnyExtensionOrigin = values.TRUST_ANY_EXTENSION_ORIGIN === 'true'
  if (Boolean(values.REVIEWER_EMAIL) !== Boolean(values.REVIEWER_CODE)) {
    throw new Error('REVIEWER_EMAIL and REVIEWER_CODE must be configured together')
  }
  if (values.REVIEWER_PAID_EMAIL) {
    if (!values.REVIEWER_EMAIL) {
      throw new Error('REVIEWER_PAID_EMAIL needs REVIEWER_EMAIL and REVIEWER_CODE')
    }
    if (values.REVIEWER_PAID_EMAIL.toLowerCase() === values.REVIEWER_EMAIL.toLowerCase()) {
      throw new Error('REVIEWER_PAID_EMAIL must be another address than REVIEWER_EMAIL')
    }
  }
  if (
    values.NODE_ENV === 'production' &&
    (!values.RESEND_API_KEY || !values.MAIL_FROM || !values.MAIL_REPLY_TO)
  ) {
    throw new Error('RESEND_API_KEY, MAIL_FROM and MAIL_REPLY_TO are required in production')
  }
  if (values.NODE_ENV === 'production' && trustAnyExtensionOrigin) {
    throw new Error(
      'Invalid server configuration: TRUST_ANY_EXTENSION_ORIGIN is not allowed in production',
    )
  }

  return {
    authSecret: values.AUTH_SECRET,
    billing: readBilling(values),
    databasePath:
      values.DATABASE_PATH === ':memory:'
        ? values.DATABASE_PATH
        : resolve(dirname(fileURLToPath(import.meta.url)), '..', values.DATABASE_PATH),
    google: readGoogle(values),
    mailFrom: values.MAIL_FROM,
    mailReplyTo: values.MAIL_REPLY_TO,
    ...(values.HEARTBEAT_URL ? { heartbeatUrl: values.HEARTBEAT_URL } : {}),
    nodeEnv: values.NODE_ENV,
    objectStoreDirectory: resolve(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      values.OBJECT_STORE_DIR,
    ),
    photos: readPhotos(values),
    port,
    resendApiKey: values.RESEND_API_KEY,
    reviewerCode: values.REVIEWER_CODE,
    reviewerEmail: values.REVIEWER_EMAIL?.toLowerCase(),
    reviewerPaidEmail: values.REVIEWER_PAID_EMAIL?.toLowerCase(),
    ...(values.R2_ACCOUNT_ID &&
    values.R2_BUCKET &&
    values.R2_ACCESS_KEY_ID &&
    values.R2_SECRET_ACCESS_KEY
      ? {
          r2: {
            accessKeyId: values.R2_ACCESS_KEY_ID,
            accountId: values.R2_ACCOUNT_ID,
            bucket: values.R2_BUCKET,
            secretAccessKey: values.R2_SECRET_ACCESS_KEY,
          },
        }
      : {}),
    serverUrl: readServerUrl(
      values.SERVER_URL ||
        (values.NODE_ENV === 'production' ? productionServerUrl : `http://localhost:${port}`),
      values.NODE_ENV,
    ),
    trustAnyExtensionOrigin,
    trustedExtensionIds: [
      ...new Set([
        chromeStoreExtensionId,
        ...values.TRUSTED_EXTENSION_IDS.split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      ]),
    ],
    // Production is behind Cloudflare. Without the header, everyone would share the edge proxy's
    // address and so one limit of three codes a minute.
    trustProxyHeader:
      values.TRUST_PROXY_HEADER?.toLowerCase() ??
      (values.NODE_ENV === 'production' ? 'cf-connecting-ip' : undefined),
  }
}
