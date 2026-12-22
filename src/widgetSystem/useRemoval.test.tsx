import { act, render, screen } from '@testing-library/preact'
import { useState } from 'preact/hooks'
import { describe, expect, it, vi } from 'vitest'

import type { Slot } from '@/layout/slots'
import { checkLayout } from '@/layout/slots'
import type { Layout } from '@/layout/slots'

import { useRemovalController } from './useRemoval'

const clock = {
  id: 'clock0aa',
  options: { showDate: false, showSeconds: false },
  slot: 'middle-centre',
  type: 'clock',
}
const LAYOUT = checkLayout({ v: 2, widgets: [clock] })

/** A Widget of a type this version does not know, and another of that type, and a third kind. */
const future = (id: string, type: string, slot: Slot) => ({
  id,
  options: { colour: 'teal' },
  slot,
  type,
})
const WITH_UNKNOWN = checkLayout({
  v: 2,
  widgets: [
    clock,
    future('futr0001', 'future-widget', 'top-left'),
    future('futr0002', 'future-widget', 'top-left'),
    future('futr0003', 'calendar', 'top-centre'),
  ],
})

/** Draws what the controller says, with a button for each thing it can do. */
function Probe({
  commit,
  layout: first,
  loaded,
  readOnly,
}: {
  commit: (next: Layout) => void
  layout: Layout
  loaded: boolean
  readOnly: boolean
}) {
  // As `useLayout` does: a commit shows at once.
  const [layout, setLayout] = useState(first)
  const { controls, notice } = useRemovalController({
    commit: (next) => {
      setLayout(next)
      commit(next)
    },
    layout,
    loaded,
    readOnly,
    saveFailures: 0,
  })
  return (
    <>
      <p data-testid="available">{String(controls.available)}</p>
      <p data-testid="notice">{notice?.message ?? ''}</p>
      <p data-testid="undo-offered">{String(notice?.action !== undefined)}</p>
      <button onClick={() => controls.remove('clock0aa')} type="button">
        remove
      </button>
      {['futr0001', 'futr0002', 'futr0003'].map((id) => (
        <button key={id} onClick={() => controls.remove(id)} type="button">
          remove {id}
        </button>
      ))}
      <button onClick={() => notice?.action?.onClick()} type="button">
        undo
      </button>
    </>
  )
}

const pressRemove = () => act(() => screen.getByRole('button', { name: 'remove' }).click())

describe('useRemovalController', () => {
  it('removes a Widget and offers to put it back', () => {
    const commit = vi.fn()
    render(<Probe commit={commit} layout={LAYOUT} loaded readOnly={false} />)

    pressRemove()

    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit.mock.calls[0]?.[0].widgets).toEqual([])
    expect(screen.getByTestId('notice').textContent).toBe('Clock removed.')
  })

  it('removes nothing, and says it cannot, before the stored Layout has arrived', () => {
    const commit = vi.fn()
    render(<Probe commit={commit} layout={LAYOUT} loaded={false} readOnly={false} />)

    pressRemove()

    expect(screen.getByTestId('available').textContent).toBe('false')
    expect(commit).not.toHaveBeenCalled()
    expect(screen.getByTestId('notice').textContent).toBe('')
  })

  it('puts nothing back once the Layout may not be changed, however late Undo is pressed', () => {
    const commit = vi.fn()
    const { rerender } = render(<Probe commit={commit} layout={LAYOUT} loaded readOnly={false} />)
    pressRemove()
    expect(commit).toHaveBeenCalledTimes(1)

    // A newer version wrote the Layout meanwhile.
    rerender(<Probe commit={commit} layout={LAYOUT} loaded readOnly />)
    act(() => screen.getByRole('button', { name: 'undo' }).click())

    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('takes the notice away, and the Widget it held, when the Layout may not be changed any more', () => {
    const commit = vi.fn()
    const { rerender } = render(<Probe commit={commit} layout={LAYOUT} loaded readOnly={false} />)
    pressRemove()
    expect(screen.getByTestId('notice').textContent).toBe('Clock removed.')

    // A newer version wrote the Layout meanwhile: an Undo that does nothing is not left up.
    rerender(<Probe commit={commit} layout={LAYOUT} loaded readOnly />)

    expect(screen.getByTestId('notice').textContent).toBe('')
    expect(screen.getByTestId('undo-offered').textContent).toBe('false')
    // And it does not come back when the Layout may be changed again: that Undo is gone.
    rerender(<Probe commit={commit} layout={LAYOUT} loaded readOnly={false} />)
    expect(screen.getByTestId('notice').textContent).toBe('')
  })

  it('removes nothing from a Layout that may not be changed', () => {
    const commit = vi.fn()
    render(<Probe commit={commit} layout={LAYOUT} loaded readOnly />)

    pressRemove()

    expect(screen.getByTestId('available').textContent).toBe('false')
    expect(commit).not.toHaveBeenCalled()
  })

  it('says which unknown Widget was removed, by the name its box has, and which could not be put back', () => {
    const commit = vi.fn()
    render(<Probe commit={commit} layout={WITH_UNKNOWN} loaded readOnly={false} />)

    act(() => screen.getByRole('button', { name: 'remove futr0003' }).click())
    expect(screen.getByTestId('notice').textContent).toBe('Unknown widget, calendar removed.')

    // Two of a type are told apart as they are on the page, by their order in the Layout.
    act(() => screen.getByRole('button', { name: 'remove futr0002' }).click())
    expect(screen.getByTestId('notice').textContent).toBe(
      'Unknown widget, future-widget 2 removed.',
    )
  })
})
