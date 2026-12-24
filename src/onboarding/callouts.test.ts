import { describe, expect, it } from 'vitest'

import { billingWords } from '@/billing/copy'

import { MARKS, NEWS, type PageTourStop, TOUR } from './callouts'
import { COPY } from './copy'

describe('the tour', () => {
  it('goes from Edit to Add on the page, then Background in the settings panel', () => {
    expect(TOUR.map(({ id }) => id)).toEqual(['tour-edit', 'tour-add', 'tour-done', 'tour-photos'])
  })

  it('mentions the free Widgets in Add and the Background in the existing Photos stop', () => {
    expect(TOUR.map(({ id }) => id)).toEqual(['tour-edit', 'tour-add', 'tour-done', 'tour-photos'])
    const add = TOUR.find(({ id }) => id === 'tour-add')
    const background = TOUR.find(({ id }) => id === 'tour-photos')
    expect(add?.body).toBe(COPY['tour-add.body'])
    expect(background).toMatchObject({
      id: 'tour-photos',
      section: 'photos',
      title: COPY['tour-photos.title'],
    })
    expect(background?.body).toBe(COPY['tour-photos.body'])
  })

  it('has a stop in the panel for Background alone, and none for the Clock or the Weather', () => {
    expect(
      TOUR.filter(({ section }) => section !== undefined).map(({ section }) => section),
    ).toEqual(['photos'])
  })

  it('has a stop on the page only where it points at something', () => {
    for (const stop of TOUR) {
      expect(stop.section === undefined).toBe(stop.target !== undefined)
    }
  })

  it('opens the Add menu on the Add stop alone, and is in edit mode from the second stop', () => {
    const pageStops = TOUR.filter((stop): stop is PageTourStop => stop.section === undefined)
    expect(pageStops.filter(({ show }) => show.adding).map(({ id }) => id)).toEqual(['tour-add'])
    expect(pageStops.map(({ show }) => show.editing)).toEqual([false, true, true])
  })

  it('says nothing of options that are on the widgets now', () => {
    for (const { body, title } of TOUR) {
      expect(`${title} ${body}`).not.toMatch(/24-hour|seconds|forecast|switch it on/i)
    }
  })

  it('keeps keyboard shortcuts out of the new-install tour and update walk', () => {
    const textForStop = ({ body, title, ...stop }: (typeof TOUR)[number]) => [
      title,
      body,
      'readOnlyBody' in stop ? stop.readOnlyBody : undefined,
      'unlessSetup' in stop ? stop.unlessSetup : undefined,
    ]
    const onboardingText = [
      ...TOUR.flatMap(textForStop),
      ...NEWS.flatMap(({ body, title, ...note }) => [
        'actionLabel' in note ? note.actionLabel : undefined,
        title,
        body,
        ...('walk' in note ? (note.walk ?? []).flatMap(textForStop) : []),
      ]),
    ]
    for (const text of onboardingText) {
      if (text !== undefined) {
        expect(text).not.toMatch(
          /keyboard|\bE\b|\bEnter\b|\barrow keys?\b|\bShift\b|\bEscape\b|\bTab\b/,
        )
      }
    }
  })
})

describe('the news', () => {
  it('has no entry for the Weather: its callout opened a settings tab that is gone', () => {
    // A person updating from 0.2.2 who never saw it must not be sent to a tab that is not there.
    // An id already stored in `dismissed` stays harmless (see useNews.test.tsx).
    expect(NEWS.map(({ id }) => id)).not.toContain('weather')
  })

  it('has no entry that opens a settings section the panel no longer has', () => {
    for (const callout of NEWS) {
      if (callout.section !== undefined) expect(['photos', 'general']).toContain(callout.section)
      if ('opens' in callout) expect(['sign-in', 'upgrade']).toContain(callout.opens)
    }
  })

  describe('the update note about the Layout', () => {
    const note = NEWS.find(({ id }) => id === 'layout')

    it('is the first one, at the Edit button', () => {
      expect(NEWS.map(({ id }) => id)).toEqual(['layout', 'accounts', 'lander-plus'])
      expect(note?.target).toBe('edit')
      expect(note?.section).toBeUndefined()
    })

    it('has a "Show me" that starts its walk', () => {
      expect(note).toMatchObject({ actionLabel: COPY['news.show-me'], walk: expect.any(Array) })
    })

    it('walks through edit mode, photo details, the new Widgets, the heart and Background', () => {
      if (!note || note.target === undefined) throw new Error('layout note is not a page callout')
      expect(note.actionLabel).toBe(COPY['news.show-me'])
      expect(note.walk?.map(({ id, target }) => [id, target])).toEqual([
        ['tour-edit', 'edit'],
        ['news-photo-details', 'photo-details'],
        ['news-widgets-add', 'menu-item'],
        ['news-photo-heart', 'photo-heart'],
        ['news-background', undefined],
      ])
      expect(note.walk?.map((stop) => ('show' in stop ? stop.show : stop.section))).toEqual([
        { adding: false, editing: false },
        { adding: false, editing: false, info: true },
        { adding: true, editing: true },
        { adding: false, editing: false, info: true },
        'photos',
      ])
    })

    it('has its title and body from the copy', () => {
      expect(note?.title).toBe(COPY['news-layout.title'])
      expect(note?.body).toBe(COPY['news-layout.body'])
    })

    it('is shown to anyone with it: not held back by the settings', () => {
      expect(note?.relevant).toBeUndefined()
      expect(note?.available).toBeUndefined()
      expect(note?.signedOut).toBeUndefined()
    })
  })

  describe('the update note about accounts', () => {
    const note = NEWS.find(({ id }) => id === 'accounts')

    it('is at the Settings button, for someone signed out, and opens signing in', () => {
      expect(note).toEqual({
        actionLabel: COPY['sign-in'],
        body: COPY['news-accounts.body'],
        id: 'accounts',
        opens: 'sign-in',
        signedOut: true,
        target: 'settings',
        title: COPY['news-accounts.title'],
      })
    })

    it('has no stop in the tour', () => {
      expect(TOUR.map(({ section }) => section)).not.toContain('account')
      expect(TOUR.map(({ target }) => target)).not.toContain('settings')
    })
  })

  describe('the note about Lander Plus', () => {
    it('is at the Settings button, for someone it is on offer to, and opens the dialog', () => {
      expect(NEWS.find(({ id }) => id === 'lander-plus')).toEqual({
        actionLabel: 'See Lander Plus',
        body: billingWords('news.body'),
        id: 'lander-plus',
        offered: true,
        opens: 'upgrade',
        target: 'settings',
        title: billingWords('news.title'),
      })
    })

    it('is the only one of the offer, with no New mark', () => {
      expect(NEWS.filter(({ offered }) => offered)).toHaveLength(1)
      expect(MARKS).not.toContain('lander-plus')
    })
  })
})
