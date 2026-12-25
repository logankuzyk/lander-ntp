import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

import { account } from '@/account/account'
import { favouritesItem } from '@/backdrop/favourites'
import { backgroundItem, DEFAULT_BACKGROUND } from '@/backdrop/storage'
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

afterEach(async () => {
  // One client for the page's life: it would still be signed in.
  await fakeBrowser.storage.local.remove('account')
  await account.refresh()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const giveUp = () => {
  press('Close')
  press('Cancel sign-in')
}
const invite = () => screen.queryByText('Sync your layout')
const changed = () => fakeBrowser.storage.local.get('sign-in-invite')
/** Moves the Clock, in edit mode. */
const moveClock = async () => {
  const frame = screen.getByRole('group', { name: 'Clock' })
  for (const key of ['Enter', 'ArrowUp', 'Enter']) fireEvent.keyDown(frame, { key })
  await settle()
}
/** What earns the invite: an edit, and Done. */
const edit = async () => {
  press('Edit')
  await moveClock()
  press('Done')
  await settle()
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
  const welcome = () => screen.findByRole('dialog', { name: 'Welcome to Lander' })

  it('is under the one button, with a Close button in the corner', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    const buttons = within(await welcome()).getAllByRole('button')
    expect(
      buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Close', 'Show me around', 'Sign in/sign up'])
    expect(document.activeElement).toBe(buttons[1])
  })

  it('answers nothing until it is done: giving up goes back to the welcome', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    await welcome()
    const set = vi.spyOn(fakeBrowser.storage.sync, 'set')
    press('Sign in/sign up')
    await screen.findByRole('dialog', { name: 'Sign in/sign up' })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)

    giveUp()
    expect(await welcome()).toBeTruthy()
    await settle()
    expect(set).not.toHaveBeenCalled()
  })

  const signIn = async () => {
    press('Sign in/sign up')
    fireEvent.input(await screen.findByLabelText('Email'), {
      target: { value: 'person@example.com' },
    })
    fireEvent.submit(screen.getByRole('button', { name: 'Send code' }).closest('form')!)
    fireEvent.input(await screen.findByLabelText('Code'), { target: { value: '123456' } })
    await waitFor(() => expect(screen.queryByLabelText('Code')).toBeNull())
  }

  it('comes back for a new account, which has no offer to sign in', async () => {
    vi.stubGlobal('fetch', fakeAccountServer().fetch)
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    await welcome()
    await signIn()

    const again = await welcome()
    expect(within(again).queryByRole('button', { name: 'Sign in/sign up' })).toBeNull()
    fireEvent.click(within(again).getByRole('button', { name: 'Show me around' }))
    expect((await screen.findByRole('note')).textContent).toContain('1 of 3')
  })

  it('does not come back for an account that has had it answered', async () => {
    const server = fakeAccountServer()
    server.put('onboarding', { dismissed: ['layout', 'accounts'], welcomed: true })
    vi.stubGlobal('fetch', server.fetch)
    await seedPage(PAGE_SEEDS.newInstall)
    render(<App />)
    await welcome()
    // Whether it is up at any time once signed in.
    const seen: boolean[] = []
    const watching = new MutationObserver(() => {
      if (account.state.status !== 'signed-in') return
      seen.push(screen.queryByRole('dialog', { name: 'Welcome to Lander' }) !== null)
    })
    watching.observe(document.body, { childList: true, subtree: true })
    await signIn()
    await waitFor(async () => expect((await onboardingItem.getValue())?.welcomed).toBe(true))
    await settle()
    watching.disconnect()
    expect(seen).not.toContain(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the sign-in invite after a change', () => {
  it('offers a new install that skips the welcome, once it has edited its Layout and pressed Done', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await drawPage()
    press('Close')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    press('Edit')
    await moveClock()
    expect(invite()).toBeNull()
    expect(await changed()).toEqual({})
    press('Done')

    const note = await screen.findByRole('note')
    expect(note.textContent).toContain('Sync your layout')
    expect(note.textContent).toContain(
      "Sign in or create an account to sync your layout across browsers. It's optional, and Lander stores your email address, settings, and layout.",
    )
    expect(note.querySelector('.callout__progress')).toBeNull()
    expect(note.dataset.side).toBe('above')
    expect(note.contains(document.activeElement)).toBe(false)
    expect(await changed()).toEqual({ 'sign-in-invite': true })
  })

  it('does not come for a setting, a background, favourites, or Done with nothing changed', async () => {
    await ready()
    await act(async () => {
      await settingsItem.setValue({ ...DEFAULT_SETTINGS, dim: false })
      await backgroundItem.setValue({ ...DEFAULT_BACKGROUND, kind: 'colour' })
      await favouritesItem.setValue({ ids: ['photo-1'], v: 1 })
    })
    press('Edit')
    await settle()
    press('Done')
    await settle()
    expect(invite()).toBeNull()
    expect(await changed()).toEqual({})
  })

  it('comes in the page where the edit was made, and in no other open one, with no synced save', async () => {
    const other = await ready()
    const sync = vi.spyOn(fakeBrowser.storage.sync, 'set')
    const mine = await drawPage()
    const page = within(mine.container as HTMLElement)
    fireEvent.click(page.getByRole('button', { name: 'Edit' }))
    const frame = page.getByRole('group', { name: 'Clock' })
    for (const key of ['Enter', 'ArrowUp', 'Enter']) fireEvent.keyDown(frame, { key })
    await settle()
    fireEvent.click(page.getByRole('button', { name: 'Done' }))
    await settle()
    expect(page.getByText('Sync your layout')).toBeTruthy()
    expect(other.container.querySelector('.callout')).toBeNull()
    expect(sync.mock.calls.map(([items]) => Object.keys(items))).toEqual([['layout']])
  })

  it('does not come for an edit the browser would not save', async () => {
    await ready()
    vi.spyOn(fakeBrowser.storage.sync, 'set').mockRejectedValue(new Error('quota'))
    await edit()
    expect(await screen.findByText("Couldn't save that. Try again in a minute.")).toBeTruthy()
    expect(invite()).toBeNull()
    expect(await changed()).toEqual({})
  })

  it('waits for Undo to end', async () => {
    await ready()
    press('Edit')
    press('Remove Clock')
    await screen.findByRole('button', { name: 'Undo' })
    press('Done')
    await settle()
    expect(invite()).toBeNull()
    const notice = screen.getByRole('button', { name: 'Undo' }).closest('.notice')!
    fireEvent.click(within(notice as HTMLElement).getByRole('button', { name: 'Dismiss' }))
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

  it('comes once: a later edit does not bring it back', async () => {
    await ready()
    await edit()
    fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: 'Dismiss' }))
    await settle()
    await edit()
    expect(invite()).toBeNull()
  })

  it.each(['Dismiss', 'Sign in'])(
    'answers with %s in one onboarding write, permanently',
    async (answer) => {
      const first = await ready()
      await edit()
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
        const dialog = screen.getByRole('dialog', { name: 'Sign in/sign up' })
        expect(dialog.contains(document.activeElement)).toBe(true)
        giveUp()
      }
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }))
      act(first.unmount)
      await drawPage()
      await edit()
      expect(invite()).toBeNull()
    },
  )

  it('offers on later pages when the tab closes before it is answered', async () => {
    const first = await ready()
    press('Edit')
    press('Remove Clock')
    press('Done')
    await settle()
    act(first.unmount)
    const second = await drawPage()
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    act(second.unmount)
    await drawPage()
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
  })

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

  it('does not count a Layout that arrives while the page is being edited', async () => {
    await ready()
    press('Edit')
    await act(async () => {
      await layoutItem.setRemoteValue({ v: 2, widgets: [] })
    })
    await settle()
    press('Done')
    await settle()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
  })

  it('is still to come after the tour, whose last stop is dismissed', async () => {
    await seedPage(PAGE_SEEDS.newInstall)
    await drawPage()
    press('Show me around')
    for (const title of [
      COPY['tour-edit.title'],
      COPY['tour-add.title'],
      COPY['tour-photos.title'],
    ]) {
      await waitFor(() => expect(screen.getByRole('note').textContent).toContain(title))
      press('Next')
    }
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toContain('4 of 4')
    press('Dismiss')
    await settle()
    expect(screen.queryByRole('note')).toBeNull()
    expect((await onboardingItem.getValue())?.dismissed).not.toContain('sign-in-invite')
    expect(await changed()).toEqual({})

    await edit()
    expect(await screen.findByText('Sync your layout')).toBeTruthy()
    expect(screen.getByRole('note').textContent).not.toContain('4 of 4')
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

  it.each(['Dismiss', 'Sign in'])(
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
      await edit()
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
    press('Close')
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
    press('Close')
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
    await screen.findByRole('dialog', { name: 'Choose which layout to keep' })
    expect(screen.queryByRole('note')).toBeNull()
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toEqual([
        'layout',
        'accounts',
        'sign-in-invite',
      ]),
    )
    await edit()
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
    await edit()
    expect(await changed()).toEqual({})
    act(first.unmount)
    await fakeBrowser.storage.local.remove('account')
    await account.refresh()
    await drawPage()
    await edit()
    expect(await changed()).toEqual({})
    expect(invite()).toBeNull()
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

  it('recordInstall leaves the invite eligible on a new install', async () => {
    await recordInstall('install')
    expect((await onboardingItem.getValue())?.dismissed).toContain('accounts')
    expect((await onboardingItem.getValue())?.dismissed).not.toContain('sign-in-invite')
  })
})
