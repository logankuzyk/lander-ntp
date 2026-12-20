import { describe, expect, it } from 'vitest'

import { NEWS, type PageCallout, type PageTourStop, TOUR } from './callouts'

describe('the tour', () => {
  it('goes from Edit to Add on the page, then Background in the settings panel', () => {
    expect(TOUR.map(({ id }) => id)).toEqual(['tour-edit', 'tour-add', 'tour-photos'])
  })

  it('mentions the free Widgets in Add and the Background in the existing Photos stop', () => {
    expect(TOUR.map(({ id }) => id)).toEqual(['tour-edit', 'tour-add', 'tour-photos'])
    const add = TOUR.find(({ id }) => id === 'tour-add')
    const background = TOUR.find(({ id }) => id === 'tour-photos')
    expect(add?.body).toBe('The Date, Analog clock and Bookmarks are in the same menu.')
    expect(background).toMatchObject({
      id: 'tour-photos',
      section: 'photos',
      title: 'Background',
    })
    expect(background?.body).toContain('how often the photo changes')
    expect(background?.body).toContain('which tags to draw from')
    expect(background?.body).toContain('solid colour')
    expect(background?.body).toContain('Pick a photo from the gallery to show it now')
    expect(background?.body).toContain('The heart in photo details keeps favourites')
    expect(background?.body).toContain('Favourites only cycles just those')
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
    expect(pageStops.map(({ show }) => show.editing)).toEqual([false, true])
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
    ]
    const onboardingText = [
      ...TOUR.flatMap(textForStop),
      ...NEWS.flatMap(({ body, title, ...note }) => [
        title,
        body,
        ...('walk' in note ? (note.walk ?? []).flatMap(textForStop) : []),
      ]),
    ]
    for (const text of onboardingText) {
      if (text !== undefined) {
        expect(text).not.toMatch(/keyboard|\bE\b|Enter|arrow|Shift/i)
        // Lowercase “tab” describes the Background settings tab; capitalized Tab names the key.
        expect(text).not.toMatch(/\bTab\b/)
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
    }
  })

  describe('the update note about the Layout', () => {
    const note = NEWS.find(({ id }) => id === 'layout')

    it('is the first entry, before the note about Widgets and backgrounds', () => {
      expect(NEWS.map(({ id }) => id)).toEqual(['layout', 'widgets-and-backgrounds'])
      expect(note?.target).toBe('edit')
      expect(note?.section).toBeUndefined()
    })

    it('has a "Show me" that starts its walk', () => {
      expect(note).toMatchObject({ actionLabel: 'Show me', walk: expect.any(Array) })
    })

    it('offers the guided walk from the production update note', () => {
      if (!note || note.target === undefined) throw new Error('layout note is not a page callout')
      expect(note.actionLabel).toBe('Show me')
      expect(note.walk?.map(({ id }) => id)).toEqual([
        'tour-edit',
        'news-photo-details',
        'tour-add',
        'tour-photos',
      ])
    })

    it('says the page can be edited and where the Clock and Weather options went', () => {
      expect(note?.title).toBe('You can edit your page now')
      expect(note?.body).toMatch(/edit mode/i)
      expect(note?.body).toMatch(/Clock and Weather options are on the widgets/)
    })

    it('says Add brings widgets back, for a page with the Clock and the Weather both off', () => {
      expect(note?.body).toMatch(/Add brings back any you had off/)
    })

    it('is shown to anyone with it: not held back by the settings', () => {
      expect(note?.relevant).toBeUndefined()
      expect(note?.available).toBeUndefined()
    })
  })

  describe('the update note about Widgets and backgrounds', () => {
    const note = NEWS.find(
      (entry): entry is PageCallout =>
        entry.id === 'widgets-and-backgrounds' && entry.target !== undefined,
    )

    it('follows the Layout note and introduces the new Widgets, Background tab and photo favourites', () => {
      expect(NEWS.map(({ id }) => id)).toEqual(['layout', 'widgets-and-backgrounds'])
      expect(note).toMatchObject({
        actionLabel: 'Show me',
        body: 'Three new widgets are in Add. Settings has a Background tab with solid colours, and photo details has a heart for favourites.',
        target: 'edit',
        title: 'New: widgets and backgrounds',
      })
    })

    it('walks through Add, the photo heart, and the Background tab', () => {
      expect(note?.walk?.map(({ id }) => id)).toEqual([
        'news-widgets-add',
        'news-photo-heart',
        'news-background',
      ])
      expect(note?.walk?.map(({ target }) => target)).toEqual([
        'menu-item',
        'photo-heart',
        undefined,
      ])
      expect(note?.walk?.map((stop) => ('show' in stop ? stop.show : null))).toEqual([
        { adding: true, editing: true },
        { adding: false, editing: false, info: true },
        null,
      ])
      expect(note?.walk?.[2]).toMatchObject({ section: 'photos' })
    })
  })
})
