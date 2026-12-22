import type { ComponentChildren } from 'preact'
import { createContext } from 'preact'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks'

import { useEditMode } from '@/components/EditMode/useEditMode'
import type { Layout } from '@/layout/slots'

import type { PageValueName, PageValues } from './definition'
import { widgetBox } from './focusBox'
import { accessibleName } from './name'
import { readOptions } from './options'
import { OptionsPopover } from './OptionsPopover'
import { useWidgetChanges } from './useWidgetChanges'

/** What a Widget's box needs of the options popover: whether there is one, and how to open it. */
export type OptionsPopoverControls = {
  /** False outside a provider (a story or a test drawing a box alone): there is no popover. */
  available: boolean
  /** Closes it. */
  close: () => void
  /** Opens a Widget's options, at one option if asked (a setup button's), or moves to them. */
  open: (id: string, focusOption?: string) => void
  /** The id of the Widget whose options are open, if any. */
  openId: string | null
  /** Opens the Widget's options, or closes them if they are open. */
  toggle: (id: string) => void
}

const NONE: OptionsPopoverControls = {
  available: false,
  close: () => {},
  open: () => {},
  openId: null,
  toggle: () => {},
}

const OptionsPopoverContext = createContext<OptionsPopoverControls>(NONE)

export const useOptionsPopover = () => useContext(OptionsPopoverContext)

/** The Widget's box on the page, by the id it is stored under: found when it is needed. */
const boxOf = (id: string) => () => widgetBox(id)

type OpenOptions = {
  /** Whether it was opened in edit mode: leaving edit mode closes only what it opened. */
  editing: boolean
  focusOption?: string
  id: string
}

type OptionsPopoverProviderProps = {
  children?: ComponentChildren
  /** Saves the whole Layout (`useLayout`'s `commit`), once for each change made. */
  commit: (next: Layout) => Promise<unknown> | void
  /** The Layout, as `useLayout` gives it. */
  layout: Layout
  /** Whether the stored Layout has arrived: until it has, nothing is committed (see `useLayout`). */
  loaded: boolean
  /** The popover is about to open: the page closes what it must not be open with. */
  onOpen: () => void
  /** A page-wide value changed (the shared 24-hour switch): the page saves it with its settings. */
  onPageValueChange: <N extends PageValueName>(name: N, value: PageValues[N]) => void
  /** Something else that shares the corner (photo details, settings) is open: this closes. */
  otherOpen: boolean
  page: PageValues
  /** Whether the settings that own page-wide values may be changed. */
  pageValuesDisabled?: boolean
}

/**
 * Holds which Widget's options are open and draws them, in a popover beside the Widget. Opening
 * and closing are the page's business, so the boxes (inside `children`) ask for them through
 * `useOptionsPopover`; where a change goes is this component's:
 *
 * - A change to the Widget's options or size goes to the Layout (see `useWidgetChanges`).
 * - A page-wide value goes to the page (`onPageValueChange`), not to the Layout.
 * - Nothing is committed before the stored Layout has arrived, or while it may not be changed
 *   (a newer version wrote it): the popover then shows the options with every control off.
 *
 * It closes on leaving edit mode if edit mode is where it was opened, when the Widget is gone
 * (another tab or device removed it), and when something else takes the corner.
 */
export function OptionsPopoverProvider({
  children,
  commit,
  layout,
  loaded,
  onOpen,
  onPageValueChange,
  otherOpen,
  page,
  pageValuesDisabled: pageValuesDisabledProp,
}: OptionsPopoverProviderProps) {
  const { canChange, editing } = useEditMode()
  const pageValuesDisabled = pageValuesDisabledProp ?? (!canChange || !loaded)
  const [opened, setOpened] = useState<OpenOptions | null>(null)

  const close = useCallback(() => setOpened(null), [])
  const onOpening = useRef(onOpen)
  onOpening.current = onOpen
  const editingNow = useRef(editing)
  editingNow.current = editing
  const open = useCallback((id: string, focusOption?: string) => {
    onOpening.current()
    setOpened({ editing: editingNow.current, focusOption, id })
  }, [])
  const openedId = opened?.id ?? null
  const toggle = useCallback(
    (id: string) => (openedId === id ? close() : open(id)),
    [close, open, openedId],
  )

  useEffect(() => {
    if (!editing && opened?.editing) close()
  }, [close, editing, opened])
  useEffect(() => {
    if (otherOpen) close()
  }, [close, otherOpen])

  // The Widget it is for, in the Layout as it is now.
  const widget = opened
    ? layout.widgets.find(
        (candidate) => candidate.kind === 'known' && candidate.placed.id === opened.id,
      )
    : undefined
  const target = widget?.kind === 'known' ? widget : null
  // A Widget that goes (another device removed it) takes its options with it for good: were they
  // only hidden, they would come back, uninvited, if it came back with the same id (an undo).
  useEffect(() => {
    if (opened && !target) close()
  }, [close, opened, target])

  const { changeOptions, changeSize } = useWidgetChanges({ canChange, commit, layout, loaded })

  const controls = useMemo<OptionsPopoverControls>(
    () => ({ available: true, close, open, openId: target ? openedId : null, toggle }),
    [close, open, openedId, target, toggle],
  )

  return (
    <OptionsPopoverContext.Provider value={controls}>
      {children}
      {opened && target && (
        <OptionsPopover
          box={boxOf(opened.id)}
          cells={target.definition.sizes.M}
          definition={target.definition}
          disabled={!canChange || !loaded}
          focusOption={opened.focusOption}
          key={opened.id}
          name={accessibleName(
            target.definition,
            readOptions(target.definition, target.placed.options),
          )}
          onChange={(next) => changeOptions(opened.id, next)}
          onClose={close}
          onPageValueChange={onPageValueChange}
          onSizeChange={(size) => changeSize(opened.id, size)}
          options={target.placed.options}
          page={page}
          pageValuesDisabled={pageValuesDisabled}
          readOnly={!canChange}
          size={target.placed.size ?? 'M'}
        />
      )}
    </OptionsPopoverContext.Provider>
  )
}
