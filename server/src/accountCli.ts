import { pathToFileURL } from 'node:url'

import { endAccount } from './accountDeletion.js'
import { exportAccount } from './accounts.js'
import { publishDeletedIds } from './backups.js'
import { loadConfig } from './config.js'
import { openDatabase } from './database.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { GoogleConnections } from './googleConnections.js'
import { createGoogleGateway } from './googleGateway.js'
import { callbackPath } from './googleRoutes.js'
import { createDirectoryObjectStore, createR2ObjectStore } from './objectStore.js'
import { createPhotoStore, Photos } from './photos.js'
import { Seal } from './seal.js'
import { createStripeGateway, type StripeGateway } from './stripeGateway.js'
import { Subscriptions } from './subscriptions.js'

const commands = [
  'allow-photos',
  'delete-account',
  'delete-photos',
  'export-account',
  'grant-complimentary',
  'mark-preview',
  'revoke-complimentary',
  'show-entitlement',
  'unmark-preview',
] as const

export async function runAccountCommand(args: string[], gateway?: StripeGateway): Promise<void> {
  const [name, email, ...noteWords] = args
  const command = commands.find((candidate) => candidate === name)
  if (!command || !email) {
    throw new Error(`Usage: accountCli.js <${commands.join('|')}> <email> [note]`)
  }

  const config = loadConfig()
  const db = openDatabase(config.databasePath)
  try {
    const user = db
      .prepare('SELECT id FROM user WHERE lower(email) = ?')
      .get(email.toLowerCase()) as { id: string } | undefined
    if (!user) throw new Error('Account not found')
    const entitlements = new Entitlements(db)
    const devices = new Devices(db, (id) => entitlements.capabilities(id).devices)
    const connections = new GoogleConnections({
      clock: { now: () => new Date() },
      db,
      entitlements,
      google: config.google && {
        gateway: createGoogleGateway(config.google, `${config.serverUrl}${callbackPath}`),
        seal: new Seal(config.google.tokenKeys),
      },
    })
    const photos = new Photos({ db, entitlements, store: createPhotoStore(config.photos) })
    switch (command) {
      case 'allow-photos':
        console.info(
          photos.unblock(user.id)
            ? 'The account may add photos again'
            : 'Nothing changed: the account was not stopped from adding photos',
        )
        break
      case 'delete-account': {
        const objectStore = config.r2
          ? createR2ObjectStore(config.r2)
          : createDirectoryObjectStore(config.objectStoreDirectory ?? 'data/objects')
        const clock = { now: () => new Date() }
        const prices = config.billing?.prices
        const stripe = gateway ?? createStripeGateway(config.billing)
        const subscriptions =
          prices && stripe
            ? new Subscriptions({ clock, db, devices, entitlements, prices, stripe })
            : undefined
        const result = await endAccount(
          { clock, connections, db, entitlements, photos, subscriptions },
          user.id,
        )
        if (result === 'billing_unavailable') {
          throw new Error(
            'Nothing was deleted: the account has a subscription that is not cancelled at Stripe. ' +
              'The line above says why. Put that right, then run this again',
          )
        }
        await publishDeletedIds(db, objectStore, new Date())
        console.info('Account deleted')
        break
      }
      case 'delete-photos': {
        // First, so that no upload under way comes after the deletion.
        photos.block(user.id)
        const { deleted, waiting } = await photos.purge(user.id)
        console.info(`Photos deleted: ${deleted}. The account may add no more`)
        if (waiting > 0) {
          console.info(
            photos.isOn
              ? `The files of ${waiting} deleted photos could not be deleted yet. The server tries again each night, and so does this command`
              : `The files of ${waiting} deleted photos are left, as own photos are off: PHOTOS_R2_BUCKET is not set`,
          )
        }
        break
      }
      case 'export-account':
        console.info(JSON.stringify(exportAccount(db, email), null, 2))
        break
      case 'grant-complimentary': {
        const isGiven = entitlements.grantComplimentary(user.id, noteWords.join(' ') || undefined)
        if (isGiven) {
          devices.reconcile(user.id)
        }
        console.info(
          isGiven
            ? 'Complimentary plan given'
            : 'Nothing changed: the account has a complimentary plan already',
        )
        break
      }
      case 'mark-preview':
        console.info(
          entitlements.markPreview(user.id)
            ? 'Marked as a preview account'
            : 'Nothing changed: it is a preview account already',
        )
        break
      case 'revoke-complimentary':
        console.info(
          entitlements.revokeComplimentary(user.id)
            ? 'Complimentary plan revoked'
            : 'Nothing changed: the account has no complimentary plan',
        )
        break
      case 'show-entitlement':
        console.info(JSON.stringify(entitlements.forExport(user.id), null, 2))
        break
      case 'unmark-preview':
        console.info(
          entitlements.unmarkPreview(user.id)
            ? 'No longer a preview account'
            : 'Nothing changed: it is not a preview account',
        )
        break
    }
  } finally {
    db.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runAccountCommand(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unknown error')
    process.exitCode = 1
  }
}
