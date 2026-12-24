import { useEffect, useRef, useState } from 'preact/hooks'

import { SYNC_NOW_EVERY_MS, syncClient } from './client'

/** Syncs at once, for someone who will not wait for the next time. It then rests for a moment. */
export function SyncNow() {
  const [resting, setResting] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const syncNow = async () => {
    if (resting) return
    setResting(true)
    setFailed(false)
    timer.current = setTimeout(() => setResting(false), SYNC_NOW_EVERY_MS)
    setFailed((await syncClient.syncNow()) === 'failed')
  }

  return (
    <>
      {/* Not `disabled`, which would drop the keyboard's focus. */}
      <button
        aria-disabled={resting}
        class="settings__button"
        onClick={() => void syncNow()}
        type="button"
      >
        Sync now
      </button>
      {failed && <p role="alert">Couldn’t sync. Check your connection and try again.</p>}
    </>
  )
}
