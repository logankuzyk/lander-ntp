import type { Slot } from '@/layout/slots'

/**
 * What the page says, to people who cannot see it, while a Widget is picked up from the keyboard
 * (see `useSlotKeys`). Plain sentences, said once each by the page's polite live region: the
 * Widget's name only when it is picked up and put down, and the place on each step, so that a run
 * of key presses is not a run of repeated names.
 */

/** A place as it is read out: how far down the stack, and how many are in it with the Widget. */
export type SpokenPlace = { at: number; count: number; slot: Slot }

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth']
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']

/** A Layout over the limit can have more in a stack than there are words here. */
const ordinal = (n: number) => ORDINALS[n - 1] ?? `number ${n}`
const number = (n: number) => NUMBERS[n - 1] ?? String(n)

/** "top left, second of three", or the Slot alone when nothing else is in it. */
function where({ at, count, slot }: SpokenPlace): string {
  const name = slot === 'middle-centre' ? 'middle' : slot.replace('-', ' ')
  return count === 1 ? name : `${name}, ${ordinal(at)} of ${number(count)}`
}

const sentence = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}.`

/** Said when a Widget is picked up: where it is and the keys that act on it. */
export const pickedUp = (name: string, place: SpokenPlace) =>
  `${name} picked up. ${sentence(where(place))} Arrow keys move it, Enter puts it down, Escape puts it back.`

/** Said after an arrow key moved it: the place it is at now. */
export const moved = (place: SpokenPlace) => sentence(where(place))

/** Said after an arrow key that had nowhere to take it. */
export const nowhere = (place: SpokenPlace) => `${sentence(where(place))} No room further that way.`

/** Said when a Widget is put down: where. */
export const putDown = (name: string, place: SpokenPlace, isBack: boolean) =>
  isBack ? `${name} put down where it was.` : `${name} put down. ${sentence(where(place))}`

/** Said when a Widget could not be put down after all (the Layout changed). */
export const couldNotPutDown = (name: string) => `${name} couldn't be put down there. It went back.`

/** Said when a Widget is put back where it was picked up. */
export const putBack = (name: string, place: SpokenPlace) =>
  `${name} put back. ${sentence(where(place))}`
