/** Stable JSON for comparing stored sync values, independent of object key insertion order. */
export function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      // As storage and JSON leave them out.
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : 1))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canon(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

/**
 * What a stored value says, to compare by: a missing `v` is version 1, so a `v` of 1 is left out.
 * The server remembers what an account has held by the SHA-256 of this, so both sides must agree on it.
 */
export function content(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return canon(value)
  const { v, ...rest } = value as { v?: unknown }
  return canon(v === 1 ? rest : value)
}
