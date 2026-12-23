export const MIN_SIZE = 0.65
export const MAX_SIZE = 1.6
export const SNAP_DISTANCE = 0.025
export const POINTS = [
  { label: 'Small', value: 0.75 },
  { label: 'Medium', value: 1 },
  { label: 'Large', value: 1.33 },
] as const

export function pageSize(value: unknown) {
  return typeof value === 'number' && value >= MIN_SIZE && value <= MAX_SIZE ? value : 1
}

export function snap(value: number) {
  return POINTS.find((point) => Math.abs(point.value - value) <= SNAP_DISTANCE)?.value ?? value
}

export function sizeText(value: number) {
  const point = POINTS.find((p) => p.value === value)
  if (point) return point.label
  const [small, medium, large] = POINTS
  if (value < small.value) return 'Smaller than Small'
  if (value < medium.value) return 'Between Small and Medium'
  if (value < large.value) return 'Between Medium and Large'
  return 'Larger than Large'
}
