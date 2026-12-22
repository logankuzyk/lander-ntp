import { useState } from 'preact/hooks'

/**
 * The first of some pictures that can be drawn, for an `<img>` that goes on to the next when one
 * fails. Failure is remembered per address, so a new one gets a fresh try with no effect to reset it.
 * `failed` is when there were some and none can be drawn.
 */
export function useFirstImage(sources: readonly (string | null | undefined)[]) {
  const [failures, setFailures] = useState<readonly string[]>([])
  const src = sources.find((source) => source && !failures.includes(source)) || null
  const fail = () => {
    if (src) setFailures((was) => (was.includes(src) ? was : [...was, src]))
  }
  return {
    failed: src === null && sources.some(Boolean),
    /** For the `<img>`, which has to have `src` as its key: its own element for each address. */
    image: {
      onError: fail,
      ref: (image: HTMLImageElement | null) => {
        // An image that failed before this ran never fires `error` again.
        if (image?.complete && image.naturalWidth === 0) fail()
      },
      src: src ?? undefined,
    },
    src,
  }
}
