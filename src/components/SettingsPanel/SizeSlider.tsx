import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { MAX_SIZE, MIN_SIZE, POINTS, sizeText, snap } from '@/settings/widgetSize'

type Props = {
  onPreview?: (value?: number) => void
  onSave: (value: number) => void
  value: number
}

export function SizeSlider({ onPreview, onSave, value }: Props) {
  const [draft, setDraft] = useState<number>()
  const pending = useRef<number>()
  const timer = useRef<number>()
  const pointer = useRef<number>()
  const current = draft ?? value
  const finish = () => {
    window.clearTimeout(timer.current)
    pointer.current = undefined
    const next = pending.current
    pending.current = undefined
    setDraft(undefined)
    onPreview?.()
    if (next !== undefined && next !== value) onSave(next)
  }
  // Flush a pending keyboard edit even when closing Settings removes the input before blur.
  const latest = useRef(finish)
  latest.current = finish
  useLayoutEffect(() => () => latest.current(), [])
  return (
    <label class="size-slider" data-held={pointer.current !== undefined}>
      Size
      <input
        aria-label="Size"
        aria-valuetext={sizeText(current)}
        max={MAX_SIZE}
        min={MIN_SIZE}
        onBlur={() => {
          if (pointer.current === undefined) finish()
        }}
        onInput={(event) => {
          const input = event.currentTarget
          const held = pointer.current !== undefined
          const next = held ? snap(input.valueAsNumber) : input.valueAsNumber
          input.value = String(next)
          pending.current = next
          setDraft(next)
          onPreview?.(next)
          if (!held) {
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(finish, 300)
          }
        }}
        onLostPointerCapture={(event) => {
          if (pointer.current === event.pointerId) finish()
        }}
        onPointerCancel={(event) => {
          if (pointer.current === event.pointerId) finish()
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || pointer.current !== undefined) return
          window.clearTimeout(timer.current)
          pointer.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId)
          setDraft(current)
        }}
        onPointerUp={(event) => {
          if (pointer.current === event.pointerId) finish()
        }}
        step="0.01"
        type="range"
        value={current}
      />
      <span aria-hidden="true">
        {POINTS.map((point) => (
          <span
            key={point.label}
            style={{ left: String((100 * (point.value - MIN_SIZE)) / (MAX_SIZE - MIN_SIZE)) + '%' }}
          >
            {point.label}
          </span>
        ))}
      </span>
    </label>
  )
}
