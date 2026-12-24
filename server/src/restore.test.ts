import { describe, expect, it } from 'vitest'

import { describeRestore, runRestore } from './restore.js'

describe('restore CLI', () => {
  it('requires a key and destination before accessing storage', async () => {
    await expect(runRestore([])).rejects.toThrow(/Usage:/)
    await expect(runRestore(['latest', '--to'])).rejects.toThrow(/Usage:/)
  })

  it('says that the restore worked when an old copy stayed, and what is in it', () => {
    const result = { deletedAccounts: 1, integrity: 'ok', key: 'dumps/a.db.gz' } as const

    expect(describeRestore({ ...result, leftovers: [] })).toEqual([
      'Restored dumps/a.db.gz; integrity_check=ok; deleted accounts removed=1',
    ])
    const lines = describeRestore({ ...result, leftovers: ['/data/lander.sqlite.old-1'] })
    expect(lines[0]).toMatch(/^Restored/)
    expect(lines[1]).toMatch(/new database is in place.*\/data\/lander\.sqlite\.old-1/)
    expect(lines[1]).toMatch(/deleted accounts/)
  })
})
