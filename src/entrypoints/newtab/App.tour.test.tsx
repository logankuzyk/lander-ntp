import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { layoutItem } from '@/layout/storage'
import { MARKS, NEWS } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { onboardingItem } from '@/onboarding/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { device } from '@/test/permissions'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

// The guided tour a new install is offered by the welcome: Edit and Add on the page, then
// Background in the settings panel. Run through the whole page with the real storage items; the
// test DOM has no layout.

/** The seeds a tour starts from: a new install, which is the Clock alone. */
const NEW_INSTALL = PAGE_SEEDS.newInstall
const SEEN_ON_INSTALL = [...NEWS.map(({ id }) => id), ...MARKS]

/** A window whose reduced-motion setting is `reduced`: the page's other media queries are off. */
const motion = (reduced: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    addEventListener: () => {},
    matches: reduced && query.includes('prefers-reduced-motion'),
    removeEventListener: () => {},
  }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  // Nothing fades, so a press acts at once (the fade has its own test below).
  motion(true)
  // The test DOM has no layout: everything is drawn at one place, enough to be found.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1100, 834, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

const note = () => screen.getByRole('note')
const title = () => note().querySelector('strong')?.textContent
const progress = () => note().querySelector('.callout__progress')?.textContent
const press = (name: string) => fireEvent.click(within(note()).getByRole('button', { name }))
const dispatchMouseEvent = (target: Element, type: string, button: number, buttons = 0) => {
  const init = { bubbles: true, button, buttons, cancelable: true }
  const event =
    type.startsWith('pointer') && typeof PointerEvent === 'function'
      ? new PointerEvent(type, { ...init, pointerType: 'mouse' })
      : new MouseEvent(type, { ...init, detail: type === 'click' ? 1 : 0 })
  target.dispatchEvent(event)
  return event
}

const otherMousePress = (target: Element, button: 1 | 2) => {
  dispatchMouseEvent(target, 'pointerdown', button, button === 1 ? 4 : 2)
  dispatchMouseEvent(target, 'mousedown', button, button === 1 ? 4 : 2)
  dispatchMouseEvent(target, 'pointerup', button)
  dispatchMouseEvent(target, 'mouseup', button)
  if (button === 2) dispatchMouseEvent(target, 'contextmenu', button)
  dispatchMouseEvent(target, 'auxclick', button)
}
const mousePress = (target: Element, button = 0) => {
  dispatchMouseEvent(target, 'pointerdown', button, 1)
  dispatchMouseEvent(target, 'mousedown', button, 1)
  dispatchMouseEvent(target, 'pointerup', button)
  dispatchMouseEvent(target, 'mouseup', button)
  fireEvent.click(target, { button, detail: 1 })
}
// The Bottom bar's button reads Done in edit mode. The settings panel's last stop has a Done of its
// own, so it is not counted.
const editing = () =>
  screen.queryAllByRole('button', { name: 'Done' }).some((done) => !done.closest('[role="dialog"]'))
const addMenu = () => screen.queryByRole('menu', { name: 'Add a widget' })

/** What the synced storage held before the page was drawn: the seed's. */
let seeded: Record<string, unknown> = {}

/** Renders the page for a seed and starts the tour from the welcome. */
async function startTour(
  seed: Parameters<typeof seedPage>[0] = NEW_INSTALL,
  also?: () => Promise<void>,
) {
  await seedPage(seed)
  await also?.()
  seeded = await fakeBrowser.storage.sync.get(null)
  const view = render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.tour'] }))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: `${COPY['welcome.heading-prefix']}Lander` }),
    ).toBeNull(),
  )
  await screen.findByRole('note')
  await waitFor(async () => expect((await onboardingItem.getValue())?.welcomed).toBe(true))
  return view
}

/** Presses Next until the note has this title. */
async function nextUntil(wanted: string) {
  for (let step = 0; step < 10 && title() !== wanted; step += 1) {
    press(COPY['tour.next'])
    await act(async () => {})
  }
  expect(title()).toBe(wanted)
}

describe('the guided tour, from the welcome of a new install', () => {
  it('starts at the Edit button, outside edit mode, with nothing opened and no settings panel', async () => {
    await startTour()

    expect(title()).toBe(COPY['tour-edit.title'])
    expect(progress()).toBe('1 of 4')
    expect(note().classList.contains('callout--beside')).toBe(true)
    expect(note().dataset.side).toBe('above')
    expect(editing()).toBe(false)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
    expect((await onboardingItem.getValue())?.welcomed).toBe(true)
  })

  it('is before the Widgets and the Bottom bar in the Tab order', async () => {
    const { container } = await startTour()

    const grid = await waitFor(() => {
      const found = container.querySelector('.slots')
      if (!found) throw new Error('nothing drawn yet')
      return found
    })
    const edit = screen.getByRole('button', { name: 'Edit' })
    expect(note().compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(note().compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('puts focus on its Next button when the welcome closes and leaves focus nowhere', async () => {
    await startTour()

    // The welcome was a modal: closing it drops focus to the page, and the note is before the
    // Widgets and the Bottom bar, so a keyboard would start after it. Next is where it carries on.
    expect(document.activeElement).toBe(
      within(note()).getByRole('button', { name: COPY['tour.next'] }),
    )
  })

  it('goes through every stop in order, doing each thing for the person', async () => {
    await startTour()
    const seen: [title: string | undefined, progress: string | undefined, editing: boolean][] = []
    const look = () => seen.push([title(), progress(), editing()])

    look()
    for (let step = 0; step < 2; step += 1) {
      press(COPY['tour.next'])
      await act(async () => {})
      look()
    }

    expect(seen).toEqual([
      [COPY['tour-edit.title'], '1 of 4', false],
      [COPY['tour-add.title'], '2 of 4', true],
      // Leaving edit mode is Next's work: the panel's own stop is next.
      [COPY['tour-photos.title'], '3 of 4', false],
    ])
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  })

  it('points the stops at the Edit button and the Add menu’s first item', async () => {
    const { container } = await startTour()
    // Where the note sits is placeBeside's business; which thing it is beside is the question.
    // The test DOM draws everything at one place, so the note is told apart by its pointer's
    // side being set, and the target by what the page has when the stop is up.
    const has = (target: string) =>
      container.querySelector(`[data-callout-target="${target}"]`) !== null

    expect(has('edit')).toBe(true)
    await nextUntil(COPY['tour-add.title'])
    // The menu is open by itself, and the note is beside its first item, not the Add button.
    expect(has('menu:clock')).toBe(true)
  })

  it('opens the Add menu by itself on the Add stop and shuts it on Next, with focus staying on Next', async () => {
    await startTour()
    const next = within(note()).getByRole('button', { name: COPY['tour.next'] })
    next.focus()

    expect(addMenu()).toBeNull()
    press(COPY['tour.next'])
    await act(async () => {})

    expect(title()).toBe(COPY['tour-add.title'])
    expect(addMenu()).not.toBeNull()
    expect(within(note()).getByRole('button', { name: COPY['tour.next'] })).toBe(next)
    expect(document.activeElement).toBe(next)

    press(COPY['tour.next'])
    await act(async () => {})

    expect(title()).toBe(COPY['tour-photos.title'])
    expect(addMenu()).toBeNull()
    expect(editing()).toBe(false)
  })

  it.each([2, 1] as const)('leaves the Add stop alone on a button %i press', async (button) => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    otherMousePress(document.body, button)
    await act(async () => {})

    expect(title()).toBe(COPY['tour-add.title'])
    expect(addMenu()).not.toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    expect(editing()).toBe(true)
  })

  it('keeps the Add stop open when pressing another item, the title or the menu area', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    const menu = addMenu()!
    const titleEl = document.querySelector('.add-menu__title')!
    const weather = within(menu).getByRole('menuitem', { name: 'Weather' })

    for (const target of [titleEl, menu, weather]) {
      const event = dispatchMouseEvent(target, 'pointerdown', 0, 1)
      await act(async () => {})
      expect(event.defaultPrevented).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
      expect(addMenu()).not.toBeNull()
      expect(title()).toBe(COPY['tour-add.title'])
    }
  })

  it.each([2, 1] as const)(
    'leaves the Background stop alone on a button %i press',
    async (button) => {
      await startTour()
      await nextUntil(COPY['tour-photos.title'])
      const settings = screen.getByRole('dialog', { name: 'Settings' })
      otherMousePress(document.body, button)
      await act(async () => {})

      expect(title()).toBe(COPY['tour-photos.title'])
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(settings)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    },
  )

  it.each([COPY['tour-edit.title'], COPY['tour-add.title'], COPY['tour-photos.title']])(
    'keeps the %s stop when the warning itself is pressed',
    async (stop) => {
      await startTour()
      if (stop !== COPY['tour-edit.title']) await nextUntil(stop)
      mousePress(document.body)
      const warning = await screen.findByRole('dialog', { name: 'Leave the tour?' })

      mousePress(warning)
      await act(async () => {})

      expect(screen.getByRole('dialog', { name: 'Leave the tour?' })).toBe(warning)
      expect(title()).toBe(stop)
      if (stop === COPY['tour-add.title']) expect(addMenu()).not.toBeNull()
      if (stop === COPY['tour-photos.title']) {
        expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
      }
    },
  )

  it('treats Escape on the Background warning as Keep going', async () => {
    await startTour()
    await nextUntil(COPY['tour-photos.title'])
    const settings = screen.getByRole('dialog', { name: 'Settings' })
    mousePress(document.body)
    const warning = await screen.findByRole('dialog', { name: 'Leave the tour?' })
    const stay = within(warning).getByRole('button', { name: COPY['tour-leave.stay'] })

    fireEvent.keyDown(stay, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(settings)
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(warning, cancel)

    expect(cancel.defaultPrevented).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBe(settings)
    expect(title()).toBe(COPY['tour-photos.title'])
  })

  it('keeps the Add menu when Keep going is pressed in the warning', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    mousePress(document.body)
    const dialog = await screen.findByRole('dialog', { name: 'Leave the tour?' })
    expect(addMenu()).not.toBeNull()

    mousePress(within(dialog).getByRole('button', { name: COPY['tour-leave.stay'] }))

    expect(addMenu()).not.toBeNull()
    expect(title()).toBe(COPY['tour-add.title'])
    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
    expect(editing()).toBe(true)
  })

  it('keeps the Add menu when the warning takes focus from one of its items', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    within(addMenu()!).getByRole('menuitem', { name: 'Weather' }).focus()

    mousePress(document.body)
    const dialog = await screen.findByRole('dialog', { name: 'Leave the tour?' })
    const stay = within(dialog).getByRole('button', { name: COPY['tour-leave.stay'] })
    expect(document.activeElement).toBe(stay)
    expect(addMenu()).not.toBeNull()

    fireEvent.click(stay)
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull(),
    )
    expect(title()).toBe(COPY['tour-add.title'])
    expect(addMenu()).not.toBeNull()
  })

  it('keeps its note and the Add menu when the note is pressed with a pointer on the Add stop', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    const next = within(note()).getByRole('button', { name: COPY['tour.next'] })

    // A press goes down before it is a click: it must not take the menu, and the note beside it,
    // away from under the pointer.
    fireEvent.pointerDown(next)
    await act(async () => {})

    expect(addMenu()).not.toBeNull()
    expect(title()).toBe(COPY['tour-add.title'])
    expect(next.isConnected).toBe(true)

    fireEvent.click(next)
    await act(async () => {})
    expect(title()).toBe(COPY['tour-photos.title'])
    expect(addMenu()).toBeNull()
  })

  it('keeps focus on the same Next button from stop to stop', async () => {
    await startTour()
    const next = within(note()).getByRole('button', { name: COPY['tour.next'] })
    next.focus()

    for (const wanted of [COPY['tour-add.title']]) {
      press(COPY['tour.next'])
      await act(async () => {})
      expect(title()).toBe(wanted)
      expect(document.activeElement).toBe(next)
    }
  })

  it('says in the Add stop that a widget may need something from the person, when no stop has it', async () => {
    await startTour()

    await nextUntil(COPY['tour-add.title'])

    expect(note().textContent).toContain(COPY['tour-add.setup'])
  })

  it('goes on to the settings panel on the last page stop: edit mode off, then Background', async () => {
    await startTour()

    await nextUntil(COPY['tour-add.title'])
    press(COPY['tour.next'])
    await act(async () => {})

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(editing()).toBe(false)
    expect(screen.getByRole('button', { name: 'Edit' }).getAttribute('aria-pressed')).toBe('false')
    // The page's note is gone; the panel draws its own.
    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(within(settings).getByRole('note').textContent).toContain('3 of 4')
    expect(within(settings).getByRole('note').textContent).toContain(COPY['tour-photos.title'])

    // Only the offer to sign in is left, back on the page.
    fireEvent.click(within(settings).getByRole('button', { name: COPY['tour.next'] }))
    await act(async () => {})
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(title()).toBe(COPY['sign-in-invite.title'])
    expect(progress()).toBe('4 of 4')
  })

  it('writes nothing to the Layout or the settings, and the record only gains welcomed', async () => {
    await startTour()

    await nextUntil(COPY['tour-photos.title'])
    const settings = screen.getByRole('dialog', { name: 'Settings' })
    fireEvent.click(within(settings).getByRole('button', { name: COPY['tour.next'] }))
    await act(async () => {})
    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})
    expect(screen.queryByRole('note')).toBeNull()

    const stored = await fakeBrowser.storage.sync.get(null)
    expect(stored.layout).toBeUndefined()
    expect(stored.settings).toEqual(seeded.settings)
    expect(stored.onboarding).toEqual({ dismissed: SEEN_ON_INSTALL, welcomed: true })
    expect(Object.keys(stored).sort()).toEqual(['onboarding', 'settings'])
  })

  it('makes no request while it runs', async () => {
    await startTour()

    await nextUntil(COPY['tour-photos.title'])

    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('is left unfinished by the Dismiss button: edit mode and the menu are put back, nothing else is stored', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    expect(addMenu()).not.toBeNull()

    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})

    expect(screen.queryByRole('note')).toBeNull()
    expect(addMenu()).toBeNull()
    expect(editing()).toBe(false)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
    const stored = await fakeBrowser.storage.sync.get(null)
    expect(stored.layout).toBeUndefined()
    expect(stored.settings).toEqual(seeded.settings)
    expect(stored.onboarding).toEqual({ dismissed: SEEN_ON_INSTALL, welcomed: true })
  })

  it('puts focus on the Edit button when it is dismissed from the keyboard', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    within(note()).getByRole('button', { name: COPY['callout.dismiss'] }).focus()

    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }))
  })

  it.each([
    ['Done', () => mousePress(screen.getByRole('button', { name: 'Done' }))],
    ['E', () => fireEvent.keyDown(window, { key: 'e' })],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ])('goes on to Background, and asks nothing, when %s leaves edit mode', async (_name, leave) => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])

    leave()
    await act(async () => {})

    expect(title()).toBe(COPY['tour-photos.title'])
    expect(progress()).toBe('3 of 4')
    expect(editing()).toBe(false)
    expect(addMenu()).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
  })

  describe('once a Widget is added', () => {
    const addDate = async () => {
      await startTour()
      await nextUntil(COPY['tour-add.title'])
      fireEvent.click(within(addMenu()!).getByRole('menuitem', { name: 'Date' }))
      await waitFor(() => expect(title()).toBe(COPY['tour-done.title']))
    }

    it('says to press Done, in edit mode, under the same number', async () => {
      await addDate()

      expect(progress()).toBe('2 of 4')
      expect(note().textContent).toContain(COPY['tour-done.body'])
      expect(editing()).toBe(true)
      expect(addMenu()).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('does not take a Widget that arrives from elsewhere for one', async () => {
      await startTour()
      await nextUntil(COPY['tour-add.title'])
      await act(async () => {
        await layoutItem.setRemoteValue({
          v: 2,
          widgets: [{ id: 'date0001', options: {}, slot: 'top-left', type: 'date' }],
        })
      })
      await screen.findByRole('group', { name: 'Date' })

      expect(title()).toBe(COPY['tour-add.title'])
      expect(addMenu()).not.toBeNull()
    })

    it('leaves the Widgets and their options to the person, and stays', async () => {
      await addDate()
      const date = screen.getByRole('group', { name: 'Date' })

      mousePress(date)
      mousePress(document.querySelector('.slots')!)
      date.focus()
      fireEvent.keyDown(date, { key: 'o' })
      const options = await screen.findByRole('dialog', { name: 'Date options' })
      mousePress(options)
      await act(async () => {})

      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
      expect(title()).toBe(COPY['tour-done.title'])
      expect(editing()).toBe(true)
    })

    it.each(['Settings', 'Next photo'])('still asks before %s takes it away', async (name) => {
      await addDate()
      mousePress(screen.getByRole('button', { name }))
      expect(await screen.findByRole('dialog', { name: 'Leave the tour?' })).toBeTruthy()
      expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
    })

    it.each([
      ['Done', () => mousePress(screen.getByRole('button', { name: 'Done' }))],
      ['Next', () => press(COPY['tour.next'])],
    ])('goes on to Background with %s, and earns no invite', async (_name, go) => {
      await addDate()
      go()
      await act(async () => {})

      expect(title()).toBe(COPY['tour-photos.title'])
      expect(progress()).toBe('3 of 4')
      expect(editing()).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Leave the tour?' })).toBeNull()
      expect(await fakeBrowser.storage.local.get('sign-in-invite')).toEqual({})
    })
  })

  it('ends when Escape is pressed on Next at the Edit stop', async () => {
    await startTour()
    const next = within(note()).getByRole('button', { name: COPY['tour.next'] })
    next.focus()

    fireEvent.keyDown(next, { key: 'Escape' })
    await act(async () => {})

    expect(screen.queryByRole('note')).toBeNull()
    expect(editing()).toBe(false)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('ends when Settings is opened from the gear, and edit mode goes with it', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await act(async () => {})

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(screen.queryAllByRole('note')).toHaveLength(0)
    expect(within(settings).queryByRole('note')).toBeNull()
    expect(editing()).toBe(false)
  })

  it('does not start again from the first stop when the settings that ended it are closed', async () => {
    await startTour()
    await nextUntil(COPY['tour-add.title'])
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await screen.findByRole('dialog', { name: 'Settings' })

    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
    await act(async () => {})
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(screen.queryByRole('note')).toBeNull()
    expect(editing()).toBe(false)
  })

  describe('where focus goes when the run ends, so that a keyboard is not dropped on the page', () => {
    it('is the settings panel when the gear opened it: its Close button, as for any settings', async () => {
      await startTour()
      await nextUntil(COPY['tour-add.title'])

      fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
      await act(async () => {})

      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }))
    })

    it('is left alone when it was on something else, such as the gear', async () => {
      await startTour()
      await nextUntil(COPY['tour-add.title'])
      const photo = screen.getByRole('button', { name: 'Next photo' })
      photo.focus()

      fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
      await act(async () => {})

      expect(document.activeElement).toBe(photo)
    })

    it('is the note’s button in the settings panel as the page’s stops end', async () => {
      await startTour()
      await nextUntil(COPY['tour-photos.title'])
      const panel = screen.getByRole('dialog', { name: 'Settings' })
      expect(document.activeElement).toBe(
        within(panel).getByRole('button', { name: COPY['tour.next'] }),
      )
    })

    it('is the Close button of the settings panel when its stops are dismissed', async () => {
      await startTour()
      await nextUntil(COPY['tour-photos.title'])
      const panel = screen.getByRole('dialog', { name: 'Settings' })

      fireEvent.click(within(panel).getByRole('button', { name: COPY['callout.dismiss'] }))
      await act(async () => {})

      expect(document.activeElement).toBe(
        within(panel).getByRole('button', { name: 'Close settings' }),
      )
    })
  })

  describe('at the end', () => {
    const toBackground = async (seed?: Parameters<typeof seedPage>[0]) => {
      await startTour(seed)
      await nextUntil(COPY['tour-photos.title'])
    }

    it.each([
      [
        'the Close button',
        () => fireEvent.click(screen.getByRole('button', { name: 'Close settings' })),
      ],
      ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ])('offers signing in after the settings are closed with %s too', async (_name, close) => {
      await toBackground()
      close()
      await act(async () => {})
      expect(title()).toBe(COPY['sign-in-invite.title'])
      expect(progress()).toBe('4 of 4')
      expect(document.activeElement).toBe(
        within(note()).getByRole('button', { name: COPY['sign-in'] }),
      )
    })

    it('does not, once the tour was dismissed in the settings', async () => {
      await toBackground()
      fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
      await act(async () => {})
      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
      await act(async () => {})
      expect(screen.queryByRole('note')).toBeNull()
    })

    it('has no such stop for someone signed in: Done ends it, in the settings', async () => {
      await toBackground({ ...NEW_INSTALL, account: 'person@example.com' })
      expect(progress()).toBe('3 of 3')
      const panel = screen.getByRole('dialog', { name: 'Settings' })
      fireEvent.click(within(panel).getByRole('button', { name: COPY['tour.done'] }))
      await act(async () => {})
      expect(within(panel).queryByRole('note')).toBeNull()
      expect(document.activeElement).toBe(
        within(panel).getByRole('button', { name: 'Close settings' }),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
      await act(async () => {})
      expect(screen.queryByRole('note')).toBeNull()
    })
  })

  it('moves on to the next stop when Edit is pressed by hand on the first', async () => {
    await startTour()

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await act(async () => {})

    expect(title()).toBe(COPY['tour-add.title'])
    expect(progress()).toBe('2 of 4')
    // The person's edit mode is theirs: dismissing the tour leaves it on.
    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})
    expect(editing()).toBe(true)
  })

  it('does not hold the news back from, or show it with, the tour: a new install has none', async () => {
    await startTour()

    expect(screen.getAllByRole('note')).toHaveLength(1)
    expect(title()).not.toBe(COPY['news-layout.title'])
  })

  it('fades a note out before acting on Next, and acts at once with reduced motion', async () => {
    motion(false)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      await startTour()

      press(COPY['tour.next'])
      expect(note().classList.contains('callout--leaving')).toBe(true)
      expect(title()).toBe(COPY['tour-edit.title'])
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })

      expect(title()).toBe(COPY['tour-add.title'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the tour after the person pressed Edit themselves on the first stop', () => {
  /** Edit pressed by hand moves the tour on to the second stop: that edit mode is theirs. */
  async function startAfterEdit() {
    await startTour()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await act(async () => {})
    expect(title()).toBe(COPY['tour-add.title'])
  }

  it('still shuts the Add menu when it is dismissed on the Add stop, and leaves their edit mode on', async () => {
    await startAfterEdit()
    await nextUntil(COPY['tour-add.title'])
    expect(addMenu()).not.toBeNull()

    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})

    expect(screen.queryByRole('note')).toBeNull()
    expect(addMenu()).toBeNull()
    expect(editing()).toBe(true)
  })

  it('still leaves edit mode on Next from Add, as pressing Done would', async () => {
    await startAfterEdit()
    await nextUntil(COPY['tour-add.title'])

    press(COPY['tour.next'])
    await act(async () => {})

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy()
    expect(title()).toBe(COPY['tour-photos.title'])
    expect(editing()).toBe(false)
  })
})

describe('the tour for a page that has a widget waiting for setup', () => {
  it('has no stop of its own for the setup button: the Add stop says it', async () => {
    await startTour(PAGE_SEEDS.tourWeatherWaiting)

    expect(progress()).toBe('1 of 4')
    await nextUntil(COPY['tour-add.title'])
    expect(progress()).toBe('2 of 4')
    expect(document.querySelector('[data-callout-target="setup"]')).not.toBeNull()
    expect(note().textContent).toContain(COPY['tour-add.setup'])
  })

  /**
   * Everything a setup button could do if the tour pressed it: ask the browser for a permission
   * (Firefox's consent), ask the device for its position, send a request, or open the Weather's
   * options at the place search. A tour through every page stop, then the settings panel's.
   */
  async function tourWithoutPressing(
    seed: Parameters<typeof seedPage>[0],
    position: PermissionState,
  ) {
    const phone = device(position)
    const permission = vi
      .spyOn(browser.permissions, 'request')
      .mockImplementation(() => Promise.resolve(false) as never)
    await startTour(seed)
    const optionsOpen = () => document.querySelector('.options-popover') !== null

    const asked: string[] = []
    for (let step = 0; step < 10 && title() !== COPY['tour-photos.title']; step += 1) {
      // The setup button is on the page, waiting, at every stop.
      expect(document.querySelector('[data-callout-target="setup"]')).not.toBeNull()
      expect(optionsOpen()).toBe(false)
      asked.push(title() ?? '')
      press(COPY['tour.next'])
      await act(async () => {})
    }

    expect(asked).toContain(COPY['tour-add.title'])
    expect(title()).toBe(COPY['tour-photos.title'])
    expect(optionsOpen()).toBe(false)
    expect(permission).not.toHaveBeenCalled()
    expect(phone.getCurrentPosition).not.toHaveBeenCalled()
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
    const stored = await fakeBrowser.storage.sync.get(null)
    expect(stored.settings).toEqual(seeded.settings)
    expect(stored.layout).toBeUndefined()
    // Still unpressed once the tour is over.
    expect(document.querySelector('[data-callout-target="setup"]')).not.toBeNull()
  }

  it('does not press the setup button of a Weather waiting for a place: no options open, nothing asked or sent', async () => {
    await tourWithoutPressing(PAGE_SEEDS.tourWeatherWaiting, 'prompt')
  })

  it('does not press the setup button of a Weather waiting for the location: no prompt, no position, nothing sent', async () => {
    await tourWithoutPressing(
      {
        ...PAGE_SEEDS.tourWeatherWaiting,
        settings: {
          ...DEFAULT_SETTINGS,
          clock: { ...DEFAULT_SETTINGS.clock, enabled: false },
          weather: { ...DEFAULT_SETTINGS.weather, enabled: true, followDevice: true },
        },
      },
      'prompt',
    )
  })
})

describe('the tour for a page with the Clock and a Weather', () => {
  it('has the same stops, and presses nothing', async () => {
    await startTour(PAGE_SEEDS.tourClockAndWeather)

    expect(progress()).toBe('1 of 4')
    await nextUntil(COPY['tour-add.title'])
    expect(document.querySelector('[data-callout-target="setup"]')).toBeNull()
    await nextUntil(COPY['tour-photos.title'])
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })
})

describe('the tour for a Layout that a newer version wrote, which cannot be changed', () => {
  const NEWER = {
    layout: {
      v: 3,
      widgets: [
        {
          id: 'clock0aa',
          options: { showDate: false, showSeconds: false },
          slot: 'middle-centre',
          type: 'clock',
        },
      ],
    },
  }
  const startNewer = () =>
    startTour(NEW_INSTALL, async () => {
      await fakeBrowser.storage.sync.set(NEWER)
    })

  it('has only the stops that do not tell the person to change anything, and says to update', async () => {
    await startNewer()

    expect(progress()).toBe('1 of 3')
    expect(note().textContent).toContain(COPY['tour-edit.read-only-body'])
    expect(note().textContent).not.toMatch(/keyboard|\bE\b|Tab|Enter|arrow|Shift/i)

    // There is no Add stop to open the menu, and no Add menu.
    press(COPY['tour.next'])
    await act(async () => {})
    expect(addMenu()).toBeNull()
    expect(progress()).toBe('2 of 3')
    expect(title()).toBe(COPY['tour-photos.title'])
    expect(editing()).toBe(false)
    expect((await fakeBrowser.storage.sync.get('layout')).layout).toEqual(NEWER.layout)
  })
})

describe('the tour for an empty page', () => {
  it('has the same stops', async () => {
    await startTour(PAGE_SEEDS.tourEmptyPage)

    expect(progress()).toBe('1 of 4')
    press(COPY['tour.next'])
    await act(async () => {})
    expect(title()).toBe(COPY['tour-add.title'])
    expect(progress()).toBe('2 of 4')
    await nextUntil(COPY['tour-photos.title'])
    expect(
      within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('note').textContent,
    ).toContain('3 of 4')
  })
})

describe('who sees the tour', () => {
  it('is not shown when the welcome is skipped', async () => {
    await seedPage(NEW_INSTALL)
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: COPY['welcome.close'] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(screen.queryByRole('note')).toBeNull()
    expect(editing()).toBe(false)
  })

  it('is not shown to an update: it sees the note about the Layout, once', async () => {
    await seedPage(PAGE_SEEDS.layoutNewsClockAndWeather)
    render(<App />)

    const shown = await screen.findByRole('note')
    expect(within(shown).getByText(COPY['news-layout.title'])).toBeTruthy()
    expect(within(shown).queryByText(/of \d/)).toBeNull()
    expect(screen.queryByRole('button', { name: COPY['welcome.tour'] })).toBeNull()
  })

  it('is not shown on a later tab, after it ran once', async () => {
    const { unmount } = await startTour()
    fireEvent.click(within(note()).getByRole('button', { name: COPY['callout.dismiss'] }))
    await act(async () => {})
    act(() => unmount())

    render(<App />)
    await screen.findByRole('button', { name: 'Edit' })
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
