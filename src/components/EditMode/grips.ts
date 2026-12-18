/** The eight pointer grips around a Widget's frame, in clockwise reading order. */
export const GRIPS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const

export type Grip = (typeof GRIPS)[number]
