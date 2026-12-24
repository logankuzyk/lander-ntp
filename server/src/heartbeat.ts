import { StatusError } from './errors.js'

export async function pingHeartbeat(
  url: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(url, { signal })
  if (!response.ok) {
    throw new StatusError(
      'HeartbeatError',
      `Heartbeat returned status ${response.status}`,
      response.status,
    )
  }
}
