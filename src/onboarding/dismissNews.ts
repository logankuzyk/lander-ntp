import type { Onboarding } from './storage'

/**
 * The record with a news callout seen off. Accounts also ends the later sign-in invite, in the
 * same write. It only ever gains ids: a device still on
 * v0.2.3 reads the same record, and an id it already holds, from the Weather's old news, stays.
 * Everything else about the record is as it was.
 */
export function dismissNews(record: Onboarding, id: string): Onboarding {
  const ids = (id === 'accounts' ? ['accounts', 'sign-in-invite'] : [id]).filter(
    (seen) => !record.dismissed.includes(seen),
  )
  return ids.length === 0 ? record : { ...record, dismissed: [...record.dismissed, ...ids] }
}
