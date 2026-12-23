import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { MAX_SIZE, MIN_SIZE, POINTS, sizeText, snap } from '@/settings/widgetSize'

type Props = {
  onPreview?: (value?: number) => void
  onSave: (value: number) => void
  value: number
}

export function SizeSlider({ onPreview, onSave, value }: Props) {
  const [draft, setDraft] = useState<number>()
  const pending = useRef<number | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)
  const pointer = useRef<number | undefined>(undefined)
  const releaseTimer = useRef<number | undefined>(undefined)
  const released = useRef<number | undefined>(undefined)
  const keyHeld = useRef(false)
  const current = draft ?? value
  const finish = () => {
    window.clearTimeout(timer.current)
    if (pointer.current !== undefined) {
      released.current = pending.current ?? value
      // Only the release task can replay the raw value. Later inputs may come from accessibility APIs.
      window.clearTimeout(releaseTimer.current)
      releaseTimer.current = window.setTimeout(() => {
        released.current = undefined
      }, 0)
    }
    pointer.current = undefined
    keyHeld.current = false
    const next = pending.current
    pending.current = undefined
    setDraft(undefined)
    onPreview?.()
    if (next !== undefined && next !== value) onSave(next)
  }
  // Flush a pending keyboard edit even when closing Settings removes the input before blur.
  const latest = useRef(finish)
  latest.current = finish
  const settle = () => {
    window.clearTimeout(timer.current)
    if (!keyHeld.current) timer.current = window.setTimeout(() => latest.current(), 300)
  }
  useLayoutEffect(
    () => () => {
      latest.current()
      window.clearTimeout(releaseTimer.current)
    },
    [],
  )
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
          // Firefox can replay the raw range value after pointerup and lost capture.
          // Only undo that echo. A keydown starts a separate, unsnapped edit.
          if (
            !held &&
            released.current !== undefined &&
            snap(input.valueAsNumber) === released.current
          ) {
            input.value = String(released.current)
            released.current = undefined
            return
          }
          released.current = undefined
          const next = held ? snap(input.valueAsNumber) : input.valueAsNumber
          input.value = String(next)
          pending.current = next
          setDraft(next)
          onPreview?.(next)
          if (!held) settle()
        }}
        onKeyDown={(event) => {
          released.current = undefined
          if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key)) {
            keyHeld.current = true
            window.clearTimeout(timer.current)
          }
        }}
        onKeyUp={() => {
          if (!keyHeld.current) return
          keyHeld.current = false
          if (pending.current !== undefined && pointer.current === undefined) settle()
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
          released.current = undefined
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
