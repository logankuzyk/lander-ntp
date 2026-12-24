import { fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ACCOUNT_DATA_DISCLOSURE } from '@/account/copy'
import { App } from '@/entrypoints/newtab/App'
import { COPY } from '@/onboarding/copy'

import meta, * as stories from './AccountsNote.stories'

const fetchSpy = vi.fn()

beforeEach(async () => {
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  // The test DOM has no layout: everything is drawn at one place, enough to be found.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(1376, 834, 40, 40),
  )
  await meta.beforeEach()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('style')
})

describe('the accounts note stories', () => {
  it('draw the note, then the sign-in form, with nothing fetched', async () => {
    render(<App />)

    expect((await screen.findByRole('note')).textContent).toContain(COPY['news-accounts.body'])
    fireEvent.click(screen.getByRole('button', { name: COPY['news.show-me'] }))

    expect(await screen.findByRole('button', { name: 'Send code' })).toBeTruthy()
    expect(screen.getByText(ACCOUNT_DATA_DISCLOSURE, { exact: false })).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('are at 1440 by 900 and at 390 by 800', () => {
    expect(stories.Laptop.globals).toEqual({ viewport: { value: 'laptop1440' } })
    expect(stories.Phone.globals).toEqual({ viewport: { value: 'phone390' } })
  })
})
