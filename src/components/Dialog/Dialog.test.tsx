import { act, fireEvent, render, screen } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { Dialog } from './Dialog'

const dialog = () => screen.getByRole<HTMLDialogElement>('dialog', { name: 'A question' })

describe('Dialog', () => {
  it('is modal, and starts focus on what is marked for it', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    render(
      <Dialog label="A question">
        <button type="button">First</button>
        <button data-dialog-focus type="button">
          Marked
        </button>
      </Dialog>,
    )

    expect(showModal).toHaveBeenCalledOnce()
    expect(document.activeElement?.textContent).toBe('Marked')
  })

  it('answers Escape, and keeps the key from what is open behind it', () => {
    const onEscape = vi.fn()
    const behind = vi.fn()
    document.addEventListener('keydown', behind)
    render(<Dialog children={null} label="A question" onEscape={onEscape} />)

    fireEvent.keyDown(dialog(), { key: 'Escape' })
    fireEvent(dialog(), new Event('cancel', { cancelable: true }))

    expect(onEscape).toHaveBeenCalledOnce()
    expect(behind).not.toHaveBeenCalled()
    document.removeEventListener('keydown', behind)
  })

  it('answers once, and is still open, when the browser closes it without asking', () => {
    const onEscape = vi.fn()
    render(<Dialog children={null} label="A question" onEscape={onEscape} />)

    fireEvent(dialog(), new Event('cancel'))
    act(() => dialog().close())

    expect(onEscape).toHaveBeenCalledOnce()
    expect(screen.getByRole<HTMLDialogElement>('dialog').open).toBe(true)
  })

  it('keeps every key from the page behind while focus is on nothing, and hands them back', () => {
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    const { unmount } = render(<Dialog children={null} label="A question" />)
    ;(document.activeElement as HTMLElement | null)?.blur()

    // Left to the browser, which cancels the dialog on Escape and moves focus on Tab.
    for (const key of ['Escape', 'e', 'Tab']) {
      expect(fireEvent.keyDown(document.body, { key })).toBe(true)
    }
    expect(behind).not.toHaveBeenCalled()

    unmount()
    fireEvent.keyDown(document.body, { key: 'e' })
    expect(behind).toHaveBeenCalledOnce()
    window.removeEventListener('keydown', behind)
  })

  it('does not count being taken away as an answer', () => {
    const onEscape = vi.fn()
    const page = (asking: boolean) => (
      <>
        <button type="button">Before</button>
        {asking && (
          <Dialog label="A question" onEscape={onEscape}>
            <button type="button">Answer</button>
          </Dialog>
        )}
      </>
    )
    const { rerender } = render(page(false))
    screen.getByText('Before').focus()
    rerender(page(true))
    const box = dialog()
    screen.getByText('Answer').focus()

    rerender(page(false))
    // The browser says it closed a moment later.
    fireEvent(box, new Event('close'))

    expect(onEscape).not.toHaveBeenCalled()
    expect(document.activeElement?.textContent).toBe('Before')
  })
})
