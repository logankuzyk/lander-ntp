import { useEffect, useRef } from 'preact/hooks'

/** Holds a primary press outside the current tour note and target before it can change the page. */
export function useStrayPress(active: boolean, target: () => Element | null, onStray: () => void) {
  const latest = useRef({ onStray, target })
  latest.current = { onStray, target }

  const heldPointer = useRef(false)

  useEffect(() => {
    if (!active) return
    const isInside = (event: Event) => {
      const path = event.composedPath()
      const node = path.find((part): part is Element => part instanceof Element)
      return (
        path.some((part) => part instanceof Element && part.matches('.callout, .welcome')) ||
        (node !== undefined && latest.current.target()?.contains(node) === true)
      )
    }
    const holdPress = (event: PointerEvent) => {
      if (event.button !== 0 || isInside(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      heldPointer.current = true
      latest.current.onStray()
    }
    const release = () => {
      window.setTimeout(() => {
        heldPointer.current = false
      }, 0)
    }
    const holdClick = (event: MouseEvent) => {
      if (!heldPointer.current || event.button !== 0 || isInside(event)) return
      heldPointer.current = false
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    document.addEventListener('pointerdown', holdPress, true)
    document.addEventListener('pointerup', release, true)
    document.addEventListener('click', holdClick, true)
    return () => {
      document.removeEventListener('pointerdown', holdPress, true)
      document.removeEventListener('pointerup', release, true)
      document.removeEventListener('click', holdClick, true)
    }
  }, [active])
}
