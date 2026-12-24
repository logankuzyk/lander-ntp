import { act, fireEvent, render, screen } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { FirstSignInChoice } from './FirstSignInChoice'

const never = () => new Promise<void>(() => {})
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

describe('first sign-in choice', () => {
  it('asks in the page’s dialog, with focus on neither answer', () => {
    render(<FirstSignInChoice choose={never} signOut={never} />)

    expect(screen.getByRole('dialog', { name: 'Choose which layout to keep' })).toBeTruthy()
    // The owner's words.
    expect(
      screen.getByText(
        "This includes your background and settings. The other one will be replaced, and you can't undo this.",
      ),
    ).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('heading'))
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it.each([
    ['Use synced layout', 'account'],
    ['Use local layout', 'browser'],
  ] as const)('%s asks sync to keep the %s page once', (label, value) => {
    const choose = vi.fn(never)
    render(<FirstSignInChoice choose={choose} signOut={never} />)

    fireEvent.click(button(label))
    fireEvent.click(button('Use local layout'))
    fireEvent.click(button('Use synced layout'))

    expect(choose).toHaveBeenCalledTimes(1)
    expect(choose).toHaveBeenCalledWith(value)
  })

  it('stays when Escape is pressed, and when the browser closes it anyway', () => {
    render(<FirstSignInChoice choose={never} signOut={never} />)
    const dialog = screen.getByRole<HTMLDialogElement>('dialog')
    const cancel = new Event('cancel', { cancelable: true })
    fireEvent(dialog, cancel)
    expect(cancel.defaultPrevented).toBe(true)

    act(() => dialog.close())
    expect(dialog.open).toBe(true)
  })

  it('offers another try, or signing out, when the answer could not be carried out', async () => {
    const choose = vi.fn(async () => {})
    const signOut = vi.fn(async () => {})
    render(<FirstSignInChoice choose={choose} signOut={signOut} />)

    fireEvent.click(button('Use local layout'))
    expect((await screen.findByRole('alert')).textContent).toContain('That didn’t work')
    fireEvent.click(button('Use local layout'))
    expect(choose).toHaveBeenCalledTimes(2)
    await screen.findByRole('alert')

    fireEvent.click(button('Sign out'))
    expect(signOut).toHaveBeenCalledOnce()
  })

  describe('when it goes', () => {
    const page = (asking: boolean, settings = false) => (
      <>
        <button type="button">A Widget</button>
        {settings && (
          <div class="settings">
            <button class="popover__close" type="button">
              Close
            </button>
          </div>
        )}
        <button data-edit-toggle type="button">
          Edit
        </button>
        {asking && <FirstSignInChoice choose={never} signOut={never} />}
      </>
    )
    const focused = () => document.activeElement?.textContent

    it('gives focus back to what had it before', () => {
      const { rerender } = render(page(false))
      button('A Widget').focus()
      rerender(page(true))
      expect(focused()).toBe('Choose which layout to keep')
      rerender(page(false))
      expect(focused()).toBe('A Widget')
    })

    it('gives focus to the settings’ Close button when they are open, and else to Edit', () => {
      const { rerender } = render(page(true, true))
      rerender(page(false, true))
      expect(focused()).toBe('Close')
      ;(document.activeElement as HTMLElement).blur()

      rerender(page(true))
      rerender(page(false))
      expect(focused()).toBe('Edit')
    })
  })
})
