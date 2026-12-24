import { afterEach, describe, expect, it, vi } from 'vitest'

import { NEWS } from './callouts'
import { COPY } from './copy'
import { planTour } from './tour'

const ids = (stops: readonly { id: string }[]) => stops.map(({ id }) => id)

describe('planTour', () => {
  it('has Edit and Add on the page, Done for after adding, then Background, for a page with a widget', () => {
    const plan = planTour({
      canChange: true,
      menu: 'menu:clock',
      setup: false,
      widget: 'widget:clock',
    })

    expect(ids(plan.page)).toEqual(['tour-edit', 'tour-add', 'tour-done'])
    expect(ids(plan.settings)).toEqual(['tour-photos'])
    expect(plan.total).toBe(3)
  })

  it('has no stop of its own for the setup button, whether or not a widget is waiting for setup', () => {
    for (const setup of [false, true]) {
      const plan = planTour({
        canChange: true,
        menu: 'menu:clock',
        setup,
        widget: 'widget:weather',
      })

      expect(ids(plan.page)).toEqual(['tour-edit', 'tour-add', 'tour-done'])
      expect(plan.total).toBe(3)
    }
  })

  it('says the setup button in the Add stop, whether or not a widget is waiting for setup', () => {
    for (const setup of [false, true]) {
      const plan = planTour({
        canChange: true,
        menu: 'menu:clock',
        setup,
        widget: 'widget:clock',
      })

      expect(plan.page.find(({ id }) => id === 'tour-add')?.body).toBe(
        `${COPY['tour-add.body']} ${COPY['tour-add.setup']}`,
      )
    }
  })

  describe('Chrome’s own bar', () => {
    const facts = {
      canChange: true,
      menu: 'menu:clock',
      setup: false,
      widget: 'widget:clock',
    } as const
    const editBody = (...args: Parameters<typeof planTour>) => planTour(...args).page[0]?.body

    afterEach(() => vi.unstubAllEnvs())

    it('is in the Edit stop of a new install in Chrome, after what the stop says', () => {
      vi.stubEnv('BROWSER', 'chrome')
      expect(editBody(facts)).toBe(`${COPY['tour-edit.body']} ${COPY['tour-edit.chrome-bar']}`)
    })

    it.each(['edge', 'firefox'])('is not there in %s, which draws no such bar', (browser) => {
      vi.stubEnv('BROWSER', browser)
      expect(editBody(facts)).toBe(COPY['tour-edit.body'])
    })

    it('is not in an update’s walk, nor where the Layout cannot be changed', () => {
      vi.stubEnv('BROWSER', 'chrome')
      const walk = NEWS.find(({ id }) => id === 'layout')
      expect(editBody(facts, walk && 'walk' in walk ? walk.walk : undefined)).toBe(
        COPY['tour-edit.body'],
      )
      expect(editBody({ ...facts, canChange: false })).toBe(COPY['tour-edit.read-only-body'])
    })
  })

  it('points the Add stop at the first item of the Add menu, which the stop opens', () => {
    const plan = planTour({
      canChange: true,
      menu: 'menu:weather',
      setup: false,
      widget: 'widget:clock',
    })

    expect(plan.page.find(({ id }) => id === 'tour-add')?.target).toBe('menu:weather')
  })

  it('leaves out the Add stop when the menu has nothing in it', () => {
    const plan = planTour({ canChange: true, menu: null, setup: false, widget: 'widget:clock' })

    expect(ids(plan.page)).toEqual(['tour-edit'])
    expect(plan.total).toBe(2)
  })

  it('has the same stops for a page with no widget (an empty page)', () => {
    const plan = planTour({ canChange: true, menu: 'menu:clock', setup: false, widget: null })

    expect(ids(plan.page)).toEqual(['tour-edit', 'tour-add', 'tour-done'])
    expect(plan.total).toBe(3)
  })

  it('says what the page is doing while each stop is up', () => {
    const plan = planTour({
      canChange: true,
      menu: 'menu:clock',
      setup: true,
      widget: 'widget:clock',
    })
    const shown = Object.fromEntries(plan.page.map(({ id, show }) => [id, show]))

    // Edit mode starts on Next from the first stop, and the Add menu is open only on its stop.
    expect(shown['tour-edit']).toEqual({ adding: false, editing: false })
    expect(shown['tour-add']).toEqual({ adding: true, editing: true })
  })

  it('numbers the stops across the page and the settings panel', () => {
    const plan = planTour({
      canChange: true,
      menu: 'menu:clock',
      setup: false,
      widget: 'widget:clock',
    })

    expect(plan.page.map(({ number }) => number)).toEqual([1, 2, 2])
    expect(plan.settings).toHaveLength(1)
    // The stop at Done is only for someone who adds a Widget, and is not counted.
    expect(plan.shown).toBe(2)
    expect(plan.total).toBe(3)
  })

  it('counts what comes after the panel’s stops', () => {
    const facts = {
      canChange: true,
      menu: 'menu:clock',
      setup: false,
      widget: 'widget:clock',
    } as const
    expect(planTour(facts, undefined, 1).total).toBe(4)
  })

  describe('for a Layout that cannot be changed (a newer version wrote it)', () => {
    const readOnly = {
      canChange: false,
      menu: 'menu:clock',
      setup: true,
      widget: 'widget:clock',
    } as const

    it('leaves out every stop that tells the person to change something', () => {
      const plan = planTour(readOnly)

      expect(ids(plan.page)).toEqual(['tour-edit'])
      expect(ids(plan.settings)).toEqual(['tour-photos'])
      expect(plan.total).toBe(2)
      expect(plan.page.map(({ number }) => number)).toEqual([1])
    })

    it('words the Edit stop for looking, and says to update', () => {
      const edit = planTour(readOnly).page.find(({ id }) => id === 'tour-edit')

      expect(edit?.body).toBe(COPY['tour-edit.read-only-body'])
      expect(edit?.body).not.toBe(COPY['tour-edit.body'])
    })

    it('words the Edit stop as it is for a Layout that can be changed', () => {
      const edit = planTour({ ...readOnly, canChange: true }).page.find(
        ({ id }) => id === 'tour-edit',
      )

      expect(edit?.body).toContain(COPY['tour-edit.body'])
    })

    it('still has the Edit stop with edit mode off', () => {
      const shown = Object.fromEntries(planTour(readOnly).page.map(({ id, show }) => [id, show]))

      expect(shown['tour-edit']).toEqual({ adding: false, editing: false })
    })
  })
})
