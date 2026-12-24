import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import { backgroundItem, DEFAULT_BACKGROUND } from '@/backdrop/storage'
import { add, checkLayout, move, remove, setOptions, setSize } from '@/layout/slots'
import { layoutItem } from '@/layout/storage'
import { COPY } from '@/onboarding/copy'
import { recordInstall } from '@/onboarding/install'
import { signInInviteItem } from '@/onboarding/signInInvite'
import { onboardingItem } from '@/onboarding/storage'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { settingsItem } from '@/settings/storage'
import { fakeAccountServer } from '@/test/accountServer'
import { PAGE_SEEDS, seedPage } from '@/test/seed'

import { App } from './App'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1376, 834, 40, 40),
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(256)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(140)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const invite = () => screen.queryByText('Sync your layout')
const changed = () => fakeBrowser.storage.local.get('sign-in-invite')
const ownChange = async () => {
  await act(async () => {
    await settingsItem.setValue({ ...(await settingsItem.getValue()), font: 'geist' })
  })
}
const drawPage = async () => {
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector('.slots')).not.toBeNull())
  await settle()
  return view
}
const ready = async () => {
  await seedPage(PAGE_SEEDS.settledInstall)
  return drawPage()
}

describe('the welcome sign-in offer', () => {
  it('answers once, opens Account without a tour, and dismisses the invite in that write', async () => {
    // Native modal dialogs refuse focus on the page behind them until they have closed.
    const focus = HTMLElement.prototype.focus
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options,
    ) {
      const modal = document.querySelector('dialog.welcome[open]')
      if (modal && !modal.contains(this)) return
      focus.call(this, options)
    })
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    const welcome = await screen.findByRole('dialog', { name: 'Welcome to Lander' })
    expect(
      within(welcome)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['No thanks', 'Show me around', 'Sign in'])
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')

    fireEvent.click(within(welcome).getByRole('button', { name: 'Sign in' }))

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(settings).getByRole('tab', { name: 'Account', selected: true })).toBeTruthy()
    await waitFor(async () =>
      expect(await onboardingItem.getValue()).toMatchObject({
        dismissed: expect.arrayContaining(['sign-in-invite']),
        welcomed: true,
      }),
    )
    await settle()
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
    expect(screen.queryByRole('note')).toBeNull()
    press('Close settings')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }))
  })
})

describe('the sign-in invite after a change', () => {
  it('offers a new install that skips the welcome, once a settings save is done', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'No thanks' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await settle()
    expect(screen.queryByRole('note')).toBeNull()

    await act(async () => {
      await settingsItem.setValue({ ...(await settingsItem.getValue()), font: 'geist' })
    })

    const invite = await screen.findByRole('note')
    expect(invite.textContent).toContain('Sync your layout')
    expect(invite.textContent).toContain(
      "Sign in or create an account to sync your layout across browsers. It's optional, and Lander stores your email address, settings, and layout.",
    )
    expect(invite.dataset.side).toBe('above')
    expect(invite.contains(document.activeElement)).toBe(false)
    expect((await fakeBrowser.storage.local.get('sign-in-invite'))['sign-in-invite']).toBe(true)
  })

  it.each([
    ['a setting', () => settingsItem.setValue({ ...DEFAULT_SETTINGS, dim: false })],
    ['a background', () => backgroundItem.setValue({ ...DEFAULT_BACKGROUND, kind: 'colour' })],
    ['favourites', () => favouritesItem.setValue({ ids: ['photo-1'], v: 1 })],
  ] as const)('remembers %s locally, with no extra synced save', async (_name, save) => {
    await ready()
    const sync = vi.spyOn(fakeBrowser.storage.sync, 'set')
    const local = vi.spyOn(fakeBrowser.storage.local, 'set')
    await act(save)

    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    expect(local.mock.calls.filter(([items]) => 'sign-in-invite' in items)).toHaveLength(1)
    expect(sync).toHaveBeenCalledOnce()
    await ownChange()
    expect(local.mock.calls.filter(([items]) => 'sign-in-invite' in items)).toHaveLength(1)
  })

  const layout = checkLayout({
    v: 2,
    widgets: [{ id: 'clock001', options: {}, slot: 'middle-centre', type: 'clock' }],
  })
  it.each([
    ['add', () => add({ layout }, 'date', () => true)],
    ['move', () => move({ layout }, 'clock001', 'top-left', 0, () => true)],
    ['resize', () => setSize({ layout }, 'clock001', 'L')],
    ['remove', () => remove({ layout }, 'clock001')],
    ['options', () => setOptions({ layout }, 'clock001', { showSeconds: true })],
  ] as const)('remembers a Widget %s', async (_name, change) => {
    await ready()
    const result = change()
    if (!result.ok) throw new Error(result.reason)
    await act(() => layoutItem.setValue(result.layout))
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    expect(await signInInviteItem.getValue()).toBe(true)
  })

  it('waits for settings and their dropdown to close after a font change', async () => {
    await ready()
    press('Settings')
    fireEvent.click(await screen.findByRole('tab', { name: 'General' }))
    fireEvent.click(screen.getByRole('combobox', { name: 'Font' }))
    fireEvent.click(screen.getByRole('option', { name: 'Geist' }))
    await waitFor(async () => expect(await signInInviteItem.getValue()).toBe(true))
    fireEvent.click(screen.getByRole('combobox', { name: 'Font' }))
    await settle()
    expect(invite()).toBeNull()
    fireEvent.keyDown(screen.getByRole('option', { name: 'Geist' }), { key: 'Escape' })
    expect(invite()).toBeNull()
    press('Close settings')
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it('waits for edit mode, the Add menu, a keyboard move, and Undo to end', async () => {
    await ready()
    press('Edit')
    const frame = screen.getByRole('group', { name: 'Clock' })
    fireEvent.keyDown(frame, { key: 'Enter' })
    fireEvent.keyDown(frame, { key: 'ArrowUp' })
    await ownChange()
    await settle()
    expect(invite()).toBeNull()
    fireEvent.keyDown(frame, { key: 'Enter' })
    press('Add')
    await settle()
    expect(invite()).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Add a widget' }), { key: 'Escape' })
    press('Remove Clock')
    await screen.findByRole('button', { name: 'Undo' })
    press('Done')
    await settle()
    expect(invite()).toBeNull()
    const notice = screen.getByRole('button', { name: 'Undo' }).closest('.notice')!
    fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: 'Dismiss' }))
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it('waits for options opened by a Setup button outside edit mode', async () => {
    await seedPage({
      ...PAGE_SEEDS.tourWeatherWaiting,
      onboarding: { dismissed: ['layout', 'accounts'], welcomed: true },
    })
    // The synced answer wins over the seed's pending welcome.
    await drawPage()
    press('Weather, Choose a place')
    await ownChange()
    await settle()
    expect(invite()).toBeNull()
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search for a place' }), {
      key: 'Escape',
    })
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it('waits for a pointer drag and edit mode to finish', async () => {
    const { container } = await ready()
    press('Edit')
    const frame = screen.getByRole('group', { name: 'Clock' })
    const pointer = {
      button: 0,
      buttons: 1,
      isPrimary: true,
      pointerId: 1,
      pointerType: 'mouse',
    }
    fireEvent.pointerDown(frame, { ...pointer, clientX: 1380, clientY: 840 })
    fireEvent.pointerMove(frame, { ...pointer, clientX: 1200, clientY: 600 })
    expect(container.querySelector('.slots--moving')).not.toBeNull()
    await ownChange()
    expect(invite()).toBeNull()
    fireEvent.pointerUp(frame, { ...pointer, buttons: 0, clientX: 1200, clientY: 600 })
    await settle()
    expect(invite()).toBeNull()
    press('Done')
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it.each(['Dismiss', 'Sign in'])(
    'answers with %s in one onboarding write, permanently',
    async (answer) => {
      const first = await ready()
      await ownChange()
      const note = await screen.findByRole('note')
      const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
      fireEvent.click(within(note).getByRole('button', { name: answer }))
      await waitFor(() => expect(invite()).toBeNull())
      await waitFor(async () =>
        expect((await onboardingItem.getValue())?.dismissed).toContain('sign-in-invite'),
      )
      await settle()
      expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
      if (answer === 'Sign in') {
        const panel = screen.getByRole('dialog', { name: 'Settings' })
        expect(within(panel).getByRole('tab', { name: 'Account', selected: true })).toBeTruthy()
        expect(panel.contains(document.activeElement)).toBe(true)
        press('Close settings')
      }
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }))
      act(first.unmount)
      await drawPage()
      await ownChange()
      await settle()
      expect(invite()).toBeNull()
    },
  )

  it('remembers a change when the tab closes before it can offer, then offers on later loads', async () => {
    const first = await ready()
    press('Edit')
    await ownChange()
    expect(invite()).toBeNull()
    act(first.unmount)
    const second = await drawPage()
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    act(second.unmount)
    await drawPage()
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it.each([0, 1])(
    'offers in tab %i, where the change was made, and in no other open one, until answered in any',
    async (source) => {
      // Each real tab has its own guarded item. Deliver this save only to that tab's listener.
      const onSave = settingsItem.onSave
      let page = 0
      vi.spyOn(settingsItem, 'onSave').mockImplementation((listener) => {
        const owner = page++
        return onSave((...args) => (owner === source ? listener(...args) : Promise.resolve()))
      })
      const first = await ready()
      const second = await drawPage()
      const saving = [first, second][source]!
      const idle = [first, second][1 - source]!
      fireEvent.click(
        within(saving.container as HTMLElement).getByRole('button', { name: 'Settings' }),
      )
      const local = vi.spyOn(fakeBrowser.storage.local, 'set')
      await ownChange()
      await settle()
      expect(idle.container.querySelector('.callout')).toBeNull()
      fireEvent.click(
        within(saving.container as HTMLElement).getByRole('button', { name: 'Close settings' }),
      )
      await waitFor(() =>
        expect(within(saving.container as HTMLElement).getByText('Sync your layout')).toBeTruthy(),
      )
      await settle()
      expect(screen.getAllByRole('note')).toHaveLength(1)
      expect(local.mock.calls.filter(([items]) => 'sign-in-invite' in items)).toHaveLength(1)
      await onboardingItem.setRemoteValue({
        dismissed: ['layout', 'accounts', 'sign-in-invite'],
        welcomed: true,
      })
      await waitFor(() => expect(invite()).toBeNull())
      act(first.unmount)
      act(second.unmount)
      await drawPage()
      expect(invite()).toBeNull()
    },
  )

  it('records a sign-in in two tabs with one onboarding write and no local pending write', async () => {
    await ready()
    await drawPage()
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    await act(async () => {
      await fakeBrowser.storage.local.set({
        account: { email: 'person@example.com', token: 'token' },
      })
    })
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual([
        ...PAGE_SEEDS.settledInstall.onboarding.dismissed,
        'sign-in-invite',
      ]),
    )
    await settle()
    expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
    expect(await changed()).toEqual({})
  })

  it('does not count browser sync, account pulls, or onboarding answers as changes', async () => {
    await ready()
    await act(async () => {
      await fakeBrowser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, font: 'geist' } })
      await settingsItem.setRemoteValue({ ...DEFAULT_SETTINGS, font: 'instrument-serif' })
      await layoutItem.setRemoteValue({ v: 2, widgets: [] })
      await backgroundItem.setRemoteValue({ ...DEFAULT_BACKGROUND, kind: 'colour' })
      await favouritesItem.setRemoteValue({ ids: ['photo-1'], v: 1 })
      await onboardingItem.setValue({
        dismissed: ['layout', 'accounts', 'another'],
        welcomed: true,
      })
    })
    await settle()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('stores no pending change after the welcome offered Sign in', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await drawPage()
    press('Sign in')
    await screen.findByRole('dialog', { name: 'Settings' })
    await ownChange()
    press('Close settings')
    await settle()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('does not count the tour and keeps a pending offer behind every stop', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await signInInviteItem.setValue(true)
    await drawPage()
    expect(invite()).toBeNull()
    press('Show me around')
    await screen.findByText(COPY['tour-edit.title'])
    expect(invite()).toBeNull()
    press('Next')
    await screen.findByText(COPY['tour-add.title'])
    expect(invite()).toBeNull()
    press('Next')
    await waitFor(() =>
      expect(screen.getByRole('note').textContent).toContain(COPY['tour-photos.title']),
    )
    expect(invite()).toBeNull()
    press('Done')
    press('Close settings')
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it('keeps a whole tour from recording a change', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await drawPage()
    press('Show me around')
    await screen.findByText(COPY['tour-edit.title'])
    press('Next')
    await screen.findByText(COPY['tour-add.title'])
    press('Next')
    await waitFor(() =>
      expect(screen.getByRole('note').textContent).toContain(COPY['tour-photos.title']),
    )
    press('Done')
    press('Close settings')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }))
    await settle()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('never shares a load with a news note, even after the note is dismissed', async () => {
    await seedPage(PAGE_SEEDS.layoutNewsClockOnly)
    await signInInviteItem.setValue(true)
    const first = await drawPage()
    expect(await screen.findByText(COPY['news-layout.title'])).toBeTruthy()
    press('Dismiss')
    await settle()
    expect(invite()).toBeNull()
    act(first.unmount)
    await drawPage()
    expect(await screen.findByText(COPY['news-accounts.title'])).toBeTruthy()
    press('Dismiss')
    await settle()
    expect((await onboardingItem.getValue())?.dismissed).toContain('sign-in-invite')
    expect(invite()).toBeNull()
  })

  it.each(['Dismiss', 'Show me'])(
    'ends both offers when accounts is answered with %s',
    async (answer) => {
      await seedPage(PAGE_SEEDS.accountsNews)
      const first = await drawPage()
      const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
      press(answer)
      await waitFor(async () =>
        expect((await onboardingItem.getValue())?.dismissed).toEqual([
          'layout',
          'accounts',
          'sign-in-invite',
        ]),
      )
      await settle()
      expect(set.mock.calls.map(([items]) => Object.keys(items))).toEqual([['onboarding']])
      await ownChange()
      expect(await changed()).toEqual({})
      act(first.unmount)
      await drawPage()
      expect(invite()).toBeNull()
    },
  )

  it.each(['settledInstall', 'accountsNews'] as const)(
    'does not show an undismissable offer with newer onboarding on %s',
    async (seed) => {
      await seedPage(PAGE_SEEDS[seed])
      const stored = await onboardingItem.getValue()
      await fakeBrowser.storage.sync.set({ onboarding: { ...stored, v: 99 } })
      await signInInviteItem.setValue(true)
      await drawPage()
      expect(screen.queryByRole('note')).toBeNull()
    },
  )

  it('does not sync an unanswered welcome when already signed in', async () => {
    await seedPage({ ...PAGE_SEEDS.newInstall, account: 'person@example.com' })
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    await drawPage()
    await screen.findByRole('dialog', { name: 'Welcome to Lander' })
    await settle()
    expect(set).not.toHaveBeenCalled()
    press('No thanks')
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toContain('sign-in-invite'),
    )
  })

  it('syncs no unanswered welcome when its answer could not be saved', async () => {
    await seedPage({ ...PAGE_SEEDS.newInstall, account: 'person@example.com' })
    await drawPage()
    await screen.findByRole('dialog', { name: 'Welcome to Lander' })
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    set.mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'))
    press('No thanks')
    await waitFor(() => expect(set).toHaveBeenCalled())
    await settle()
    expect((await fakeBrowser.storage.sync.get('onboarding')).onboarding).toBeUndefined()
  })

  it.each(['settings', 'layout'])('does not offer on a page with newer %s', async (key) => {
    await seedPage(PAGE_SEEDS.settledInstall)
    await fakeBrowser.storage.sync.set({
      [key]: key === 'settings' ? { ...DEFAULT_SETTINGS, v: 99 } : { v: 99, widgets: [] },
    })
    await signInInviteItem.setValue(true)
    await drawPage()
    expect(invite()).toBeNull()
  })

  it('dismisses both on sign-in, holds the offer behind the first question, and keeps it gone on sign-out', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    await signInInviteItem.setValue(true)
    const server = fakeAccountServer()
    server.put('layout', { v: 2, widgets: [] })
    await layoutItem.setRemoteValue({
      v: 2,
      widgets: [{ id: 'clock001', options: {}, slot: 'middle-centre', type: 'clock' }],
    })
    vi.stubGlobal('fetch', server.fetch)
    const first = await drawPage()
    await act(async () => {
      await fakeBrowser.storage.local.set({
        account: { email: 'person@example.com', token: 'token' },
      })
    })
    await screen.findByRole('region', { name: 'Choose which page to keep' })
    expect(screen.queryByRole('note')).toBeNull()
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual([
        'layout',
        'accounts',
        'sign-in-invite',
      ]),
    )
    await ownChange()
    await act(async () => {
      await fakeBrowser.storage.local.remove('account')
      await account.refresh()
    })
    await settle()
    expect(screen.queryByRole('note')).toBeNull()
    act(first.unmount)
    await drawPage()
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('does not remember changes while signed in or after the invite has been answered', async () => {
    await seedPage({ ...PAGE_SEEDS.settledInstall, account: 'person@example.com' })
    const first = await drawPage()
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toContain('sign-in-invite'),
    )
    await ownChange()
    expect(await changed()).toEqual({})
    act(first.unmount)
    await fakeBrowser.storage.local.remove('account')
    await account.refresh()
    await drawPage()
    await ownChange()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('keeps an answer in another tab ahead of a pending local read', async () => {
    await ready()
    let release!: (value: boolean) => void
    const get = vi.spyOn(signInInviteItem, 'getValue').mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve
        }),
    )
    const saving = settingsItem.setValue({ ...DEFAULT_SETTINGS, font: 'geist' })
    await waitFor(() => expect(get).toHaveBeenCalled())
    await onboardingItem.setRemoteValue({
      dismissed: ['layout', 'accounts', 'sign-in-invite'],
      welcomed: true,
    })
    await act(async () => {
      release(false)
      await saving
    })
    expect(await changed()).toEqual({})
  })

  it('reports a refused sign-in dismissal and retries on the next page', async () => {
    await seedPage(PAGE_SEEDS.accountsNews)
    const first = await drawPage()
    vi.spyOn(fakeBrowser.storage.sync, 'set').mockRejectedValueOnce(new Error('quota'))
    await act(async () => {
      await fakeBrowser.storage.local.set({
        account: { email: 'person@example.com', token: 'token' },
      })
    })
    expect(await screen.findByText("Couldn't save that. Try again in a minute.")).toBeTruthy()
    expect((await onboardingItem.getValue())?.dismissed).not.toContain('sign-in-invite')
    act(first.unmount)
    await drawPage()
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toContain('sign-in-invite'),
    )
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('does not record an unsuccessful or guarded save', async () => {
    await ready()
    await fakeBrowser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, v: 99 } })
    await expect(settingsItem.setValue(DEFAULT_SETTINGS)).rejects.toThrow()
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set').mockRejectedValueOnce(new Error('quota'))
    await expect(favouritesItem.setValue({ ids: ['p'], v: 1 })).rejects.toThrow('quota')
    set.mockRestore()
    await settle()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('recordInstall leaves the invite eligible on a new install', async () => {
    await recordInstall('install')
    expect((await onboardingItem.getValue())?.dismissed).toContain('accounts')
    expect((await onboardingItem.getValue())?.dismissed).not.toContain('sign-in-invite')
  })
})
