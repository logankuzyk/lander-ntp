// An answer from another service that was not a good one.
export class StatusError extends Error {
  readonly code: string

  constructor(
    override readonly name: string,
    message: string,
    status: number,
  ) {
    super(message)
    this.code = `HTTP_${status}`
  }
}

// The kind of error, such as `TypeError ECONNREFUSED`, for a log. Its message, stack and cause can
// hold an address, an email or what a caller sent, so none of them may be logged.
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown'
  const { code, errcode } = error as { code?: unknown; errcode?: unknown }
  const { code: causeCode } = (error.cause ?? {}) as { code?: unknown }
  const words = [code, causeCode].filter(
    (value) => typeof value === 'string' && /^[A-Z0-9_]+$/.test(value),
  )
  return [error.name, ...words, ...(typeof errcode === 'number' ? [errcode] : [])].join(' ')
}
