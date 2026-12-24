import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { type Server as HttpServer } from 'node:http'
import { basename } from 'node:path'
import { type DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

import { createApp } from './app.js'
import { createServerMailer } from './auth.js'
import { Backups, restoreLeftovers } from './backups.js'
import { loadConfig, type ServerConfig } from './config.js'
import { openDatabase } from './database.js'
import { errorKind } from './errors.js'
import { createGoogleGateway } from './googleGateway.js'
import { callbackPath } from './googleRoutes.js'
import { pingHeartbeat } from './heartbeat.js'
import { createProcessProcessor } from './imageProcess.js'
import { oneAtATime } from './images.js'
import { createDirectoryObjectStore, createR2ObjectStore, type ObjectStore } from './objectStore.js'
import { createPhotoStore } from './photos.js'
import { Seal } from './seal.js'
import { createStripeGateway } from './stripeGateway.js'
import { Sweeps } from './sweeps.js'

export type StartServerOptions = {
  config?: ServerConfig
  db?: DatabaseSync
  objectStore?: ObjectStore
  shutdownTimeoutMs?: number
  sweeps?: Sweeps
}

function makeObjectStore(config: ServerConfig): ObjectStore {
  return config.r2
    ? createR2ObjectStore(config.r2)
    : createDirectoryObjectStore(config.objectStoreDirectory ?? 'data/objects')
}

function nextNightlyTime(now: Date): Date {
  const next = new Date(now)
  next.setUTCHours(3, 17, 0, 0)
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1)
  return next
}

export function scheduleNightlyBackup(backups: Backups, clock: { now: () => Date }): () => void {
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  const schedule = () => {
    if (stopped) return
    const now = clock.now()
    const delay = nextNightlyTime(now).getTime() - now.getTime()
    timer = setTimeout(() => {
      void backups
        .runNightly()
        .catch(() => undefined)
        .finally(schedule)
    }, delay)
    timer.unref()
  }
  schedule()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}

export function startBackupMaintenance(backups: Backups, clock: { now: () => Date }) {
  const startup = backups
    .ensureRecentDump()
    .catch((error: unknown) => console.error('Startup database dump failed', errorKind(error)))
  const stop = scheduleNightlyBackup(backups, clock)
  return { startup, stop }
}

export async function startServer(options: StartServerOptions = {}) {
  const config = options.config ?? loadConfig()
  const db = options.db ?? openDatabase(config.databasePath)
  const leftovers = await restoreLeftovers(config.databasePath)
  if (leftovers.length > 0) {
    console.warn(
      `A restore was interrupted and left ${leftovers.map((path) => basename(path)).join(', ')} ` +
        'beside the database. It may hold deleted accounts. Remove it once the server works',
    )
  }
  const clock = { now: () => new Date() }
  const objectStore = options.objectStore ?? makeObjectStore(config)
  const backups = new Backups({
    clock,
    databasePath: config.databasePath,
    db,
    ...(config.heartbeatUrl
      ? {
          heartbeat: async (signal: AbortSignal) => {
            await pingHeartbeat(config.heartbeatUrl!, signal)
          },
        }
      : {}),
    objectStore,
    reviewers: config,
  })
  const sweeps = options.sweeps ?? new Sweeps(clock)
  const photoStore = createPhotoStore(config.photos)
  if (!photoStore && config.nodeEnv === 'production') {
    console.warn('Own photos are off, as PHOTOS_R2_BUCKET is not set')
  }
  const converting = new AbortController()
  const app = await createApp({
    clock,
    config,
    db,
    getClientAddress: (context) => getConnInfo(context).remote.address,
    ...(config.google
      ? {
          google: {
            gateway: createGoogleGateway(config.google, `${config.serverUrl}${callbackPath}`),
            seal: new Seal(config.google.tokenKeys),
          },
        }
      : {}),
    mailer: createServerMailer(config),
    objectStore,
    ...(photoStore
      ? {
          photos: {
            images: oneAtATime(createProcessProcessor({ signal: converting.signal })),
            store: photoStore,
          },
        }
      : {}),
    stripe: createStripeGateway(config.billing),
    sweeps,
  })
  let stopBackupSchedule: () => void = () => undefined
  if (config.nodeEnv !== 'test') {
    const maintenance = startBackupMaintenance(backups, clock)
    stopBackupSchedule = maintenance.stop
    sweeps.start()
  }
  const server = serve({ fetch: app.fetch, port: config.port }) as HttpServer

  let shuttingDown = false
  const shutdown = () => {
    if (shuttingDown) return
    shuttingDown = true
    converting.abort()

    let isServerClosed = false
    let haveSweepsEnded = false
    const finish = () => {
      if (!isServerClosed || !haveSweepsEnded) return
      clearTimeout(shutdownTimer)
      process.removeListener('SIGTERM', shutdown)
      process.removeListener('SIGINT', shutdown)
      if (db.isOpen) db.close()
      stopBackupSchedule()
    }
    const endSweeps = () => {
      haveSweepsEnded = true
      finish()
    }
    const shutdownTimer = setTimeout(() => {
      server.closeAllConnections()
      endSweeps()
    }, options.shutdownTimeoutMs ?? 10_000)
    shutdownTimer.unref()
    void sweeps.stop().then(endSweeps)
    server.close(() => {
      isServerClosed = true
      finish()
    })
    server.closeIdleConnections()
  }

  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)

  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await startServer()
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown startup error'
    console.error(`Server failed to start: ${message}`)
    process.exitCode = 1
  }
}
