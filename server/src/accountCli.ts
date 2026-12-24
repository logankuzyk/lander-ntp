import { pathToFileURL } from 'node:url'

import { deleteAccount, exportAccount } from './accounts.js'
import { publishDeletedIds } from './backups.js'
import { loadConfig } from './config.js'
import { openDatabase } from './database.js'
import { Devices } from './devices.js'
import { Entitlements } from './entitlements.js'
import { createDirectoryObjectStore, createR2ObjectStore } from './objectStore.js'

const commands = [
  'delete-account',
  'export-account',
  'grant-complimentary',
  'mark-preview',
  'revoke-complimentary',
  'show-entitlement',
  'unmark-preview',
] as const

export async function runAccountCommand(args: string[]): Promise<void> {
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
    switch (command) {
      case 'delete-account': {
        const objectStore = config.r2
          ? createR2ObjectStore(config.r2)
          : createDirectoryObjectStore(config.objectStoreDirectory ?? 'data/objects')
        deleteAccount(db, user.id, new Date())
        await publishDeletedIds(db, objectStore, new Date())
        console.info('Account deleted')
        break
      }
      case 'export-account':
        console.info(JSON.stringify(exportAccount(db, email), null, 2))
        break
      case 'grant-complimentary': {
        const isGiven = entitlements.grantComplimentary(user.id, noteWords.join(' ') || undefined)
        if (isGiven) {
          new Devices(db, (id) => entitlements.capabilities(id).devices).reconcile(user.id)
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
  await runAccountCommand(process.argv.slice(2))
}
