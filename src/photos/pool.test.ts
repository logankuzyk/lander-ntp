import { describe, expect, it } from 'vitest'

import { makePhoto } from '@/test/fixtures'

import { poolFor as wholePoolFor } from './pool'

const photos = [
  makePhoto('ordinary', { tags: [{ name: 'Water', optIn: false, slug: 'water' }] }),
  makePhoto('pattern', { tags: [{ name: 'Patterns', optIn: true, slug: 'patterns' }] }),
  makePhoto('both', {
    tags: [
      { name: 'Patterns', optIn: true, slug: 'patterns' },
      { name: 'Water', optIn: false, slug: 'water' },
    ],
  }),
]

/** What all but own photos need of a pool. */
const poolFor = (options: Parameters<typeof wholePoolFor>[0]) => {
  const { favouritesGone, ids, source } = wholePoolFor(options)
  return { favouritesGone, ids, source }
}

describe('poolFor', () => {
  it('uses present favourites alone, even when tags and pattern tags would exclude them', () => {
    expect(
      poolFor({
        favourites: ['ordinary', 'both'],
        favouritesOnly: true,
        photos,
        tags: ['patterns'],
      }),
    ).toEqual({ favouritesGone: false, ids: ['ordinary', 'both'], source: 'favourites' })
  })

  it('falls back to the usual tag pool and reports when every favourite is gone', () => {
    expect(
      poolFor({ favourites: ['removed'], favouritesOnly: true, photos, tags: ['water'] }),
    ).toEqual({ favouritesGone: true, ids: ['ordinary', 'both'], source: 'tags' })
  })

  it('uses the all pool when favourites only is off', () => {
    expect(poolFor({ favourites: ['ordinary'], favouritesOnly: false, photos, tags: [] })).toEqual({
      favouritesGone: false,
      ids: ['ordinary'],
      source: 'all',
    })
  })

  it('does not judge favourites against the bundled fallback photo', () => {
    expect(
      poolFor({
        favourites: ['fallback'],
        favouritesOnly: true,
        photos: [makePhoto('fallback')],
        tags: ['water'],
      }),
    ).toEqual({ favouritesGone: false, ids: ['fallback'], source: 'all' })
  })
})

describe('the choice between Lander’s photos and own ones', () => {
  const own = ['own-1', 'own-2']
  const base = {
    favourites: [] as string[],
    favouritesOnly: false,
    own,
    photos,
    tags: [] as string[],
  }
  type Options = Parameters<typeof wholePoolFor>[0]
  it.each<[string, Partial<Options>, string[], string]>([
    ['Lander’s', { choice: 'lander' }, ['ordinary'], 'all'],
    ['own', { choice: 'own' }, own, 'own'],
    ['both', { choice: 'both' }, ['ordinary', ...own], 'all'],
    ['own, with tags', { choice: 'own', tags: ['water'] }, own, 'own'],
    [
      'both, with tags',
      { choice: 'both', tags: ['patterns'] },
      ['pattern', 'both', ...own],
      'tags',
    ],
    ['own, with none left', { choice: 'own', own: [] }, ['ordinary'], 'all'],
    ['both, with none left', { choice: 'both', own: [] }, ['ordinary'], 'all'],
    [
      'favourites of both sets, whatever the choice',
      { choice: 'lander', favourites: ['own-2', 'ordinary', 'own-gone'], favouritesOnly: true },
      ['ordinary', 'own-2'],
      'favourites',
    ],
    [
      'the choice, when no favourite is there',
      { choice: 'own', favourites: ['own-gone'], favouritesOnly: true },
      own,
      'own',
    ],
    [
      'both, with only the bundled photo of Lander’s',
      { choice: 'both', photos: [makePhoto('fallback')] },
      own,
      'all',
    ],
    [
      'an own favourite, with only the bundled photo of Lander’s',
      { favourites: ['own-1'], favouritesOnly: true, photos: [makePhoto('fallback')] },
      ['own-1'],
      'favourites',
    ],
  ])('cycles %s', (_name, options, ids, source) => {
    const pool = wholePoolFor({ ...base, ...options })
    expect(pool).toMatchObject({ ids, source })
    // Whatever is cycled, only Lander's stand in for it.
    expect(pool.standIn.some((id) => id.startsWith('own-'))).toBe(false)
    expect(pool.standIn).not.toEqual([])
  })
})
