export const SMALL_SIZE = 0.75
export const LARGE_SIZE = 1.33
export const SIZE_CHOICES = [
  { label: 'Small', value: String(SMALL_SIZE) },
  { label: 'Medium', value: '1' },
  { label: 'Large', value: String(LARGE_SIZE) },
]

export function pageSize(value: unknown) {
  return value === SMALL_SIZE || value === LARGE_SIZE ? value : 1
}
