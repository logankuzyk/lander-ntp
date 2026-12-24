import { waitFor } from 'storybook/test'

/** How many looks in a row, 50 ms apart, a Widget is in the same place before it is taken hold of. */
const STILL_LOOKS = 6

type Point = readonly [x: number, y: number]

/**
 * For a story's `play`, after `startEditing`: presses a Widget and moves it to a point of the
 * window, given as fractions of its width and height, and holds it there, so that the story is
 * shown with the Widget in the air. Nothing is let go, so nothing is saved.
 */
export async function holdDrag(widget: HTMLElement, to: Point) {
  // The Widgets are put in place once they have been measured, and move once more when a reading or
  // a font arrives: taken hold of before then, a Widget would be held by another part of it.
  const boxNow = () => JSON.stringify(widget.getBoundingClientRect())
  let last = ''
  let still = 0
  await waitFor(
    () => {
      const now = boxNow()
      still = now === last ? still + 1 : 0
      last = now
      if (still < STILL_LOOKS || widget.getBoundingClientRect().width === 0) {
        throw new Error('not in place yet')
      }
    },
    { interval: 50, timeout: 5_000 },
  )
  const { height, left, top, width } = widget.getBoundingClientRect()
  const from: Point = [left + width / 2, top + height / 2]
  const point = (type: string, [clientX, clientY]: Point) =>
    widget.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX,
        clientY,
        isPrimary: true,
        pointerId: 1,
        pointerType: 'mouse',
      }),
    )
  point('pointerdown', from)
  point('pointermove', [from[0] + 8, from[1]])
  // The areas are drawn at the first move, and the one aimed at with the next.
  await new Promise((resolve) => requestAnimationFrame(resolve))
  point('pointermove', [window.innerWidth * to[0], window.innerHeight * to[1]])
}
