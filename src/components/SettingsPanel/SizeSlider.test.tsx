import { fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SizeSlider } from './SizeSlider'

afterEach(() => vi.useRealTimers())

function draw() {
  const onSave = vi.fn()
  const onPreview = vi.fn()
  const { unmount } = render(<SizeSlider onPreview={onPreview} onSave={onSave} value={1} />)
  const slider = screen.getByRole('slider', { name: 'Size' }) as HTMLInputElement
  slider.setPointerCapture = vi.fn()
  const input = (value: number) => fireEvent.input(slider, { target: { value: String(value) } })
  return { input, onPreview, onSave, slider, unmount }
}

describe('page Size', () => {
  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'previews while held and saves once on %s',
    (end) => {
      const { input, onPreview, onSave, slider } = draw()
      fireEvent.pointerDown(slider, { button: 0, pointerId: 4 })
      for (const [raw, expected] of [
        [0.76, 0.75],
        [0.91, 0.91],
        [1.01, 1],
        [1.32, 1.33],
      ] as const) {
        input(raw)
        expect(onPreview).toHaveBeenLastCalledWith(expected)
      }
      expect(onSave).not.toHaveBeenCalled()
      expect(slider.getAttribute('aria-valuetext')).toBe('Large')
      fireEvent(slider, new PointerEvent(end, { bubbles: true, pointerId: 4 }))
      expect(slider.closest('label')?.dataset.held).toBe('false')
      expect(onSave.mock.calls).toEqual([[1.33]])
    },
  )
  it.each(['settles', 'closes'])(
    'keeps keyboard steps around Medium and saves once when the panel %s',
    (end) => {
      vi.useFakeTimers()
      const { input, onPreview, onSave, unmount } = draw()
      input(0.99)
      input(1)
      input(1.01)
      expect(onPreview).toHaveBeenLastCalledWith(1.01)
      expect(onSave).not.toHaveBeenCalled()
      if (end === 'closes') unmount()
      vi.advanceTimersByTime(500)
      expect(onSave.mock.calls).toEqual([[1.01]])
    },
  )
})
