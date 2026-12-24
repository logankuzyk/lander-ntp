import { pathToFileURL } from 'node:url'

import { restoreDump, type RestoreResult } from './backups.js'
import { loadBackupConfig } from './config.js'
import { createDirectoryObjectStore, createR2ObjectStore } from './objectStore.js'

/** A whole dump comes in one answer, over whatever line there is. */
const downloadTimeoutMs = 10 * 60 * 1000

export function describeRestore(result: RestoreResult): string[] {
  const { deletedAccounts, integrity, key, leftovers } = result
  return [
    `Restored ${key}; integrity_check=${integrity}; deleted accounts removed=${deletedAccounts}`,
    ...leftovers.map(
      (path) =>
        `The new database is in place, but the copy ${path} could not be removed. ` +
        'It may hold deleted accounts: remove it by hand, or restore again',
    ),
  ]
}

export async function runRestore(args: string[]): Promise<void> {
  const key = args[0]
  const targetIndex = args.indexOf('--to')
  const targetPath = targetIndex >= 0 ? args[targetIndex + 1] : undefined
  const replace = args.includes('--replace')
  if (!key || !targetPath || targetIndex < 0) {
    throw new Error(
      'Usage: npm run restore -- <object key or latest> --to <path> [--replace] [--server-stopped]',
    )
  }
  const config = loadBackupConfig()
  const objectStore = config.r2
    ? createR2ObjectStore(config.r2, downloadTimeoutMs)
    : createDirectoryObjectStore(config.objectStoreDirectory ?? 'data/objects')
  const result = await restoreDump(key, {
    liveDatabasePath: config.databasePath,
    objectStore,
    replace,
    serverStopped: args.includes('--server-stopped'),
    targetPath,
  })
  for (const line of describeRestore(result)) console.info(line)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runRestore(process.argv.slice(2))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown restore error'
    console.error(`Restore failed: ${message}`)
    process.exitCode = 1
  }
}
