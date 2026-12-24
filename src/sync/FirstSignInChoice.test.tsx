import { fireEvent, render, screen } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { FirstSignInChoice } from './FirstSignInChoice'

describe('first sign-in choice', () => {
  it('asks in the words of the page, in the callouts’ look', () => {
    render(<FirstSignInChoice choose={vi.fn()} />)

    const question = screen.getByRole('region', { name: 'Choose which page to keep' })
    expect(question.classList.contains('callout')).toBe(true)
    expect(screen.getByText('This choice covers every setting and the Layout.')).toBeTruthy()
  })

  it.each([
    ["Use your account's page", 'account'],
    ["Keep this browser's", 'browser'],
  ] as const)('%s asks sync to keep the %s page once', (label, value) => {
    const choose = vi.fn()
    render(<FirstSignInChoice choose={choose} />)

    const button = screen.getByRole('button', { name: label })
    fireEvent.click(button)

    expect(choose).toHaveBeenCalledTimes(1)
    expect(choose).toHaveBeenCalledWith(value)
  })

  describe('when it goes', () => {
    const page = (asking: boolean, settings = false) => (
      <>
        {asking && <FirstSignInChoice choose={vi.fn()} />}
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
      </>
    )
    const answer = () => screen.getByRole('button', { name: "Keep this browser's" }).focus()
    const focused = () => document.activeElement?.textContent

    it('gives focus back to what had it before', () => {
      const { rerender } = render(page(true))
      screen.getByRole('button', { name: 'A Widget' }).focus()
      answer()
      rerender(page(false))
      expect(focused()).toBe('A Widget')
    })

    it('gives focus to the settings’ Close button when they are open, and else to Edit', () => {
      const { rerender } = render(page(true, true))
      answer()
      rerender(page(false, true))
      expect(focused()).toBe('Close')
      ;(document.activeElement as HTMLElement).blur()

      rerender(page(true))
      answer()
      rerender(page(false))
      expect(focused()).toBe('Edit')
    })

    it('leaves focus that is elsewhere alone', () => {
      const { rerender } = render(page(true))
      screen.getByRole('button', { name: 'A Widget' }).focus()
      rerender(page(false))
      expect(focused()).toBe('A Widget')
    })
  })
})
