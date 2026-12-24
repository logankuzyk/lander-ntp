import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { COPY } from '@/onboarding/copy'

import { Welcome } from './Welcome'

const renderWelcome = () => {
  const onSkip = vi.fn()
  const onTour = vi.fn()
  const onSignIn = vi.fn()
  render(<Welcome onSignIn={onSignIn} onSkip={onSkip} onTour={onTour} />)
  return { onSignIn, onSkip, onTour }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Welcome', () => {
  it('opens as a modal named by the wordmark', () => {
    renderWelcome()

    const dialog = screen.getByRole<HTMLDialogElement>('dialog', {
      name: `${COPY['welcome.heading-prefix']}Lander`,
    })
    expect(dialog.open).toBe(true)
    expect(screen.getByText(COPY['welcome.body'])).toBeTruthy()
    expect(screen.getByRole('button', { name: COPY['welcome.close'] })).toBeTruthy()
    expect(screen.getByRole('button', { name: COPY['welcome.tour'] })).toBeTruthy()
  })

  it('offers the tour, fading out before it starts', async () => {
    const { onSkip, onTour } = renderWelcome()
    const tour = screen.getByRole('button', { name: COPY['welcome.tour'] })

    fireEvent.click(tour)
    // A second press during the fade is not a second answer.
    fireEvent.click(tour)

    expect(screen.getByRole('dialog').classList.contains('dialog--leaving')).toBe(true)
    expect(onTour).not.toHaveBeenCalled()

    await waitFor(() => expect(onTour).toHaveBeenCalledOnce())
    expect(onSkip).not.toHaveBeenCalled()
  })

  it('can be skipped with the button', async () => {
    const { onSkip, onTour } = renderWelcome()

    fireEvent.click(screen.getByRole('button', { name: COPY['welcome.close'] }))

    await waitFor(() => expect(onSkip).toHaveBeenCalledOnce())
    expect(onTour).not.toHaveBeenCalled()
  })

  it('fades out on Escape rather than closing on the spot', async () => {
    const { onSkip } = renderWelcome()
    // What the browser fires for Escape, before it closes a modal.
    const cancel = new Event('cancel', { cancelable: true })

    fireEvent(screen.getByRole('dialog'), cancel)

    expect(cancel.defaultPrevented).toBe(true)
    expect(onSkip).not.toHaveBeenCalled()
    await waitFor(() => expect(onSkip).toHaveBeenCalledOnce())
  })

  it('counts as skipped if the browser closes it anyway', async () => {
    const { onSkip } = renderWelcome()

    fireEvent(screen.getByRole('dialog'), new Event('close'))

    await waitFor(() => expect(onSkip).toHaveBeenCalledOnce())
  })

  it('does not wait when motion is turned down', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { onSkip } = renderWelcome()

    fireEvent.click(screen.getByRole('button', { name: COPY['welcome.close'] }))

    expect(onSkip).toHaveBeenCalledOnce()
  })
})
