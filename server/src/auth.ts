import { betterAuth } from 'better-auth'
import { bearer, emailOTP } from 'better-auth/plugins'
import { createHmac } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import type { ServerConfig } from './config.js'
import { errorKind, StatusError } from './errors.js'
import type { MailLimits } from './mailLimits.js'

export type MailMessage = { html: string; subject: string; text: string; to: string }

export type Mailer = { send: (message: MailMessage) => Promise<void> }

type AuthDependencies = {
  config: ServerConfig
  db: DatabaseSync
  mailer: Mailer
  mailLimits: MailLimits
}

type LogLevel = 'debug' | 'error' | 'info' | 'warn'

type CreatedSession = { id: string; userId: string }

// Better Auth puts what the caller sent, such as a refused Origin header, after a colon in its
// messages, and whole errors in the values after them. No log may hold an address, an email, a
// code or a token, so this keeps only the fixed words and the kind of error.
function logWithoutRequestData(level: LogLevel, message: string, ...values: unknown[]): void {
  const [words] = message.replace(/^\[better-auth\] (Warning: )?/, '').split(':')
  const cause = values.find((value) => value instanceof Error)
  const error = cause && errorKind(cause)
  const write = level === 'error' ? console.error : console.warn
  write(JSON.stringify({ error, level, message: words, source: 'better-auth' }))
}

export function sendSignInEmail(mailer: Mailer, email: string, code: string) {
  const text = `Your Lander sign-in code is ${code}. It expires in five minutes. Ignore this email if you did not ask for a code.`
  return mailer.send({
    html: `<p>${text}</p>`,
    subject: 'Your Lander sign-in code',
    text,
    to: email,
  })
}

export function createResendMailer(config: ServerConfig, fetcher: typeof fetch = fetch): Mailer {
  if (!config.resendApiKey || !config.mailFrom || !config.mailReplyTo) {
    throw new Error('Mail delivery is not configured')
  }

  return {
    send: async (message) => {
      const response = await fetcher('https://api.resend.com/emails', {
        body: JSON.stringify({
          from: config.mailFrom,
          html: message.html,
          reply_to: config.mailReplyTo,
          subject: message.subject,
          text: message.text,
          to: message.to,
        }),
        headers: {
          authorization: `Bearer ${config.resendApiKey}`,
          'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(),
        },
        method: 'POST',
      })
      if (!response.ok) {
        throw new StatusError('MailDeliveryError', 'Email delivery failed', response.status)
      }
    },
  }
}

export function createServerMailer(config: ServerConfig): Mailer {
  return config.nodeEnv === 'production'
    ? createResendMailer(config)
    : createConsoleMailer(config.nodeEnv)
}

export function createConsoleMailer(nodeEnv: ServerConfig['nodeEnv']): Mailer {
  return {
    send: async (message) => {
      if (nodeEnv !== 'development') throw new Error('Console mailer is development-only')
      console.info(`[Lander development email] ${message.text}`)
    },
  }
}

export async function createAuth(
  { config, db, mailer, mailLimits }: AuthDependencies,
  onSessionCreated: (session: CreatedSession) => Promise<void>,
) {
  const options = {
    advanced: {
      database: { validateSchema: false },
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: config.trustProxyHeader ? [config.trustProxyHeader] : [] },
    },
    appName: 'Lander NTP',
    basePath: '/api/auth',
    baseURL: config.serverUrl,
    database: db,
    databaseHooks: {
      session: {
        create: {
          after: async (session: CreatedSession) => onSessionCreated(session),
          before: async (session: { ipAddress?: string | null }) => ({
            data: { ...session, ipAddress: null },
          }),
        },
      },
    },
    logger: { log: logWithoutRequestData },
    // Its router would otherwise print an unexpected error whole. The app answers and logs it.
    onAPIError: { throw: true },
    plugins: [
      emailOTP({
        allowedAttempts: 3,
        expiresIn: 5 * 60,
        generateOTP: ({ email }) =>
          email.toLowerCase() === config.reviewerEmail ? config.reviewerCode : undefined,
        otpLength: 6,
        sendVerificationOTP: async ({ email, otp }) => {
          if (email.toLowerCase() === config.reviewerEmail && config.reviewerCode) return
          await mailLimits.send(email, () => sendSignInEmail(mailer, email, otp))
        },
        // With a key, as anyone with a copy of the database could try all million codes on a plain hash.
        storeOTP: {
          hash: async (otp) => createHmac('sha256', config.authSecret).update(otp).digest('hex'),
        },
      }),
      bearer(),
    ],
    rateLimit: {
      customRules: { '/email-otp/send-verification-otp': false as const },
      enabled: true,
      max: 100,
      window: 60,
    },
    secret: config.authSecret,
    session: { expiresIn: 60 * 60 * 24 * 60, freshAge: 0, updateAge: 60 * 60 * 24 },
    trustedOrigins: [
      ...config.trustedExtensionIds.map((id) => `chrome-extension://${id}`),
      'moz-extension://*',
      ...(config.trustAnyExtensionOrigin ? ['chrome-extension://'] : []),
    ],
  }

  const auth = betterAuth(options)
  const context = await auth.$context
  await context.runMigrations()
  return auth
}
