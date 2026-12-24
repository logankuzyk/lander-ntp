import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { describe, expect, it } from 'vitest'

import { ACCOUNT_DATA_DISCLOSURE } from '@/account/copy'
import { onboardingItem } from '@/onboarding/storage'
import { BOOKMARKS_PERMISSION_REFUSAL_TEXT } from '@/widgets/Bookmarks/definition'

import meta, * as stories from './SettingsPanel.stories'

type StoryName = Exclude<keyof typeof stories, 'default'>

/** Draws a story as Storybook does, minus the page decorator: its args through the meta's render. */
const renderStory = (name: StoryName) => {
  const args = { ...meta.args, ...stories[name].args }
  return render(<>{meta.render(args as never)}</>)
}

const selectedTab = () => screen.getByRole('tab', { selected: true }).textContent

describe('settings panel stories', () => {
  it.each(['PhotosCycling', 'General'] as const)(
    'opens Permissions in %s using fake permission access',
    async (name) => {
      renderStory(name)

      fireEvent.click(screen.getByRole('tab', { name: 'Permissions' }))

      expect(await screen.findByRole('button', { name: 'Grant Bookmarks' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Grant Location' })).toBeTruthy()
    },
  )

  it.each([
    ['Photo', 'Background'],
    ['Colour', 'Background'],
    ['ColourCustom', 'Background'],
    ['ColourHexError', 'Background'],
    ['PhotosCycling', 'Background'],
    ['PhotoHeld', 'Background'],
    ['General', 'General'],
    ['AccountSignedOut', 'Account'],
    ['AccountCodeSent', 'Account'],
    ['AccountWrongCode', 'Account'],
    ['AccountSignedIn', 'Account'],
    ['AccountTwoDevices', 'Account'],
    ['AccountThreeDevices', 'Account'],
    ['AccountPendingDevice', 'Account'],
    ['AccountDeleteConfirm', 'Account'],
    ['AccountDeleteFailed', 'Account'],
    ['AccountNeverSynced', 'Account'],
    ['AccountSignedOutElsewhere', 'Account'],
    ['AccountPaused', 'Account'],
    ['AccountConsentRefused', 'Account'],
    ['PermissionsGranted', 'Permissions'],
    ['PermissionsNoneGranted', 'Permissions'],
    ['PermissionsLocationBlocked', 'Permissions'],
    ['PermissionsFirefoxWithConsent', 'Permissions'],
    ['PermissionsFirefoxWithoutConsent', 'Permissions'],
    ['PermissionsRefusal', 'Permissions'],
    ['WithTheTour', 'Background'],
    ['FromNewerVersion', 'Background'],
  ] as const)('%s opens on %s', (name, tab) => {
    renderStory(name)

    expect(selectedTab()).toBe(tab)
  })

  it('shows a held photo and keeps Favourites only available in PhotoHeld', () => {
    renderStory('PhotoHeld')

    expect(screen.getByText(/This photo is held/)).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Favourites only' })).toBeTruthy()
  })

  it('walks the tour in WithTheTour', () => {
    renderStory('WithTheTour')

    expect(screen.getByText('1 of 1')).toBeTruthy()
  })

  it('says to update, and turns the section off, in FromNewerVersion', () => {
    renderStory('FromNewerVersion')

    expect(screen.getByText('Update Lander to change this.')).toBeTruthy()
    expect(screen.getByRole('tabpanel').querySelector('fieldset[disabled]')).not.toBeNull()
  })

  it('has nothing of the Clock or the Weather in a story about the page', () => {
    renderStory('General')

    expect(screen.queryByRole('tab', { name: /clock|weather/i })).toBeNull()
  })

  it('says what Lander stores, directly above Send code, in AccountSignedOut', () => {
    renderStory('AccountSignedOut')
    const sentence = screen.getByText(ACCOUNT_DATA_DISCLOSURE, { exact: false })
    expect(sentence.nextElementSibling).toBe(screen.getByRole('button', { name: 'Send code' }))
  })

  it('shows the code field in AccountCodeSent', () => {
    renderStory('AccountCodeSent')
    expect(screen.getByLabelText('Code')).toBeTruthy()
  })

  it('shows the wrong-code message in AccountWrongCode', () => {
    renderStory('AccountWrongCode')
    expect(screen.getByRole('alert').textContent).toContain('wrong or has expired')
  })

  it('shows the signed-in account in AccountSignedIn', () => {
    renderStory('AccountSignedIn')
    expect(screen.getByText('person@example.com')).toBeTruthy()
    expect(screen.getByText('Last synced 2 hours ago')).toBeTruthy()
  })

  it('says it has not synced yet in AccountNeverSynced', () => {
    renderStory('AccountNeverSynced')
    expect(screen.getByText('Not synced yet')).toBeTruthy()
  })

  it('offers no way to delete the account in AccountPendingDevice', () => {
    renderStory('AccountPendingDevice')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull()
  })

  it('keeps the settings in state, so a switch responds', () => {
    renderStory('PhotosCycling')
    const dim = screen.getByRole('switch', { name: 'Dim the photo' }) as HTMLInputElement
    expect(dim.checked).toBe(true)

    fireEvent.click(dim)

    expect(
      (screen.getByRole('switch', { name: 'Dim the photo' }) as HTMLInputElement).checked,
    ).toBe(false)
  })

  it('shows the refused permission explanation in PermissionsRefusal', async () => {
    renderStory('PermissionsRefusal')
    fireEvent.click(await screen.findByRole('button', { name: 'Grant Bookmarks' }))

    const refusal = await screen.findByText(BOOKMARKS_PERMISSION_REFUSAL_TEXT)
    expect(refusal.id).toBe(
      screen.getByRole('button', { name: 'Grant Bookmarks' }).getAttribute('aria-describedby'),
    )
  })

  it('shows Grant and Revoke as button text with each permission in its accessible name', async () => {
    renderStory('PermissionsGranted')

    const bookmarks = screen.getByText('Bookmarks').closest('li')!
    const weatherPlace = screen.getByText('Weather place').closest('li')!
    expect(
      (await within(bookmarks).findByRole('button', { name: 'Revoke Bookmarks' })).textContent,
    ).toBe('Revoke')
    expect(
      (await within(weatherPlace).findByRole('button', { name: 'Revoke Weather place' }))
        .textContent,
    ).toBe('Revoke')
  })

  it('marks the Background tab as new until it is selected', async () => {
    await onboardingItem.setValue({ dismissed: [], welcomed: true })
    renderStory('TabNew')

    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: /Background/ }).querySelector('.new-mark'),
      ).toBeTruthy(),
    )
    expect((await onboardingItem.getValue())?.dismissed).not.toContain('photos')
    fireEvent.click(screen.getByRole('tab', { name: 'Background' }))
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: /Background/ }).querySelector('.new-mark')).toBeNull(),
    )
    await waitFor(async () =>
      expect((await onboardingItem.getValue())?.dismissed).toContain('photos'),
    )
  })
})
