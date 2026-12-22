import { waitFor } from 'storybook/test'

type Point = readonly [x: number, y: number]

/**
 * For a story's `play`, after `startEditing`: presses a Widget and moves it to a point of the
 * window, given as fractions of its width and height, and holds it there, so that the story is
 * shown with the Widget in the air. Nothing is let go, so nothing is saved.
 */
export async function holdDrag(widget: HTMLElement, to: Point) {
  // The Widgets are put in place once they have been measured.
  await waitFor(() => {
    if (widget.getBoundingClientRect().width === 0) throw new Error('not drawn yet')
  })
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
