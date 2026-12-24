import { useId, useState } from 'preact/hooks'

import { billingWords as w } from '@/billing/copy'
import { largestUrl } from '@/photos/image'
import type { ShownPhoto } from '@/photos/schema'

type Point = { x: number; y: number }

type ChooseViewProps = {
  /** Moves the page to this point, and says whether it could be saved. */
  onChoose: (point: Point) => Promise<boolean>
  photo: ShownPhoto
}

/** How far an arrow key moves the point, in percent. */
const STEP = 5
const ARROWS: Record<string, [number, number] | undefined> = {
  ArrowDown: [0, STEP],
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
}

const percent = (value: number) => Math.round(Math.min(100, Math.max(0, value)) * 10) / 10

/** The whole photo, small, to point at what the page keeps in view when it crops it. */
export function ChooseView({ onChoose, photo }: ChooseViewProps) {
  const about = useId()
  const [hasFailed, setHasFailed] = useState(false)
  const point = { x: photo.focalX ?? 50, y: photo.focalY ?? 50 }
  const choose = async (x: number, y: number) => {
    setHasFailed(false)
    if (!(await onChoose({ x: percent(x), y: percent(y) }))) setHasFailed(true)
  }
  const place = w('photos.view.at', {
    x: String(Math.round(point.x)),
    y: String(Math.round(point.y)),
  })

  return (
    <div class="choose-view">
      <p id={about}>{w('photos.view.how')}</p>
      <button
        aria-describedby={about}
        aria-label={w('photos.view.point')}
        class="choose-view__photo"
        onClick={(event) => {
          // Enter and the space bar point at nothing.
          if (event.detail === 0) return
          const { height, left, top, width } = event.currentTarget.getBoundingClientRect()
          void choose(
            ((event.clientX - left) / width) * 100,
            ((event.clientY - top) / height) * 100,
          )
        }}
        onKeyDown={(event) => {
          const by = ARROWS[event.key]
          if (!by) return
          event.preventDefault()
          void choose(point.x + by[0], point.y + by[1])
        }}
        style={{ '--ratio': photo.width / photo.height }}
        type="button"
      >
        <img alt="" src={largestUrl(photo)} />
        <span class="choose-view__point" style={{ left: `${point.x}%`, top: `${point.y}%` }} />
      </button>
      <p class="visually-hidden" role="status">
        {place}
      </p>
      {hasFailed && <p role="alert">{w('photos.view.failed')}</p>}
    </div>
  )
}
