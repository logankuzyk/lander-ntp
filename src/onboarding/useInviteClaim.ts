import { useEffect, useRef, useState } from 'preact/hooks'

// Where Web Locks are unavailable, pages in the same document still share one offer.
let held = false

/** One page at a time. Its claim lasts until it closes, including while a menu hides the note. */
export function useInviteClaim(ready: boolean): boolean {
  const [claimed, setClaimed] = useState(false)
  const attempted = useRef(false)
  const active = useRef(true)
  const release = useRef<() => void>(() => {})

  useEffect(
    () => () => {
      active.current = false
      release.current()
    },
    [],
  )

  useEffect(() => {
    if (!ready || attempted.current) return
    attempted.current = true
    if (navigator.locks) {
      void navigator.locks
        .request('lander-sign-in-invite', { ifAvailable: true }, async (lock) => {
          if (!lock || !active.current) return
          const closed = new Promise<void>((resolve) => {
            release.current = resolve
          })
          setClaimed(true)
          await closed
        })
        .catch(() => {})
    } else if (!held) {
      held = true
      release.current = () => {
        held = false
      }
      setClaimed(true)
    }
  }, [ready])

  return claimed
}
