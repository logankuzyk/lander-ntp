import { errorKind } from './errors.js'

/**
 * Work for each night. It must be safe to do twice, and must end soon after the signal is aborted,
 * without touching the database again: that is about to close.
 */
export type Sweep = (signal: AbortSignal) => Promise<void>

/** Over five hours after the nightly dump, so that the two never meet. */
function nextTime(now: Date): Date {
  const next = new Date(now)
  next.setUTCHours(8, 41, 0, 0)
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1)
  return next
}

/** Runs every sweep once a night, one after another. */
export class Sweeps {
  private running: Promise<void> = Promise.resolve()
  private readonly stopping = new AbortController()
  private readonly sweeps: { name: string; run: Sweep }[] = []
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly clock: { now: () => Date }) {}

  register(name: string, run: Sweep): void {
    this.sweeps.push({ name, run })
  }

  /** All of them now. It never fails: what goes wrong is logged. */
  run(): Promise<void> {
    this.running = this.runEach()
    return this.running
  }

  start(): void {
    if (this.stopping.signal.aborted) return
    const now = this.clock.now()
    this.timer = setTimeout(
      () => void this.run().then(() => this.start()),
      nextTime(now).getTime() - now.getTime(),
    )
    this.timer.unref()
  }

  /** For good. Done once the sweep that is running, if any, has ended. */
  stop(): Promise<void> {
    clearTimeout(this.timer)
    this.stopping.abort()
    return this.running
  }

  private async runEach(): Promise<void> {
    const { signal } = this.stopping
    for (const { name, run } of this.sweeps) {
      if (signal.aborted) return
      try {
        await run(signal)
      } catch (error) {
        // Its own way to end when it is told to.
        if (signal.aborted) return
        console.error(
          JSON.stringify({
            error: errorKind(error),
            level: 'error',
            message: 'A nightly sweep failed',
            source: 'sweeps',
            sweep: name,
          }),
        )
      }
    }
  }
}
