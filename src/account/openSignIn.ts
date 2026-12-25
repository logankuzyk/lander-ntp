import { useLayoutEffect, useRef } from 'preact/hooks'

const OPEN = 'lander:sign-in'

/** Page-local only: has the page open signing in. */
export function openSignIn() {
  document.dispatchEvent(new Event(OPEN))
}

/** Runs when something on the page asks to sign in. */
export function useOpenSignIn(open: () => void) {
  const latest = useRef(open)
  latest.current = open
  useLayoutEffect(() => {
    const listener = () => latest.current()
    document.addEventListener(OPEN, listener)
    return () => document.removeEventListener(OPEN, listener)
  }, [])
}
