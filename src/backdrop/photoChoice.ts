import type { Background, createBackgroundItem } from './storage'

export const PHOTO_CHOICES = ['lander', 'own', 'both'] as const

/** Which photos cycle: Lander's, the person's own, or both. */
export type PhotoChoice = (typeof PHOTO_CHOICES)[number]

/** An unknown saved choice remains intact for a newer version and counts as none here. */
export const photoChoice = ({ photos }: Background): PhotoChoice =>
  PHOTO_CHOICES.find((choice) => choice === photos) ?? 'lander'

/** The first own photo is here: it joins what cycles, unless own photos already do. */
export async function includeOwnPhotos(
  item: Pick<ReturnType<typeof createBackgroundItem>, 'read' | 'setValue'>,
): Promise<void> {
  const { newer, value } = await item.read()
  const isFree = value.photos === undefined || value.photos === 'lander'
  if (!newer && isFree) await item.setValue({ ...value, photos: 'both' })
}
