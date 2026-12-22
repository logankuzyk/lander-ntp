import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'

import { useEditMode } from '@/components/EditMode/useEditMode'
import { FIXED_REM, SCALE } from '@/components/Slots/naturalSize'
import type { Slot } from '@/layout/slots'

import type {
  Cells,
  PageValues,
  StateMessages,
  TimedWidgetSource,
  WidgetDefinition,
  WidgetSize,
  WidgetSource,
  WidgetViewProps,
} from './definition'
import { accessibleName } from './name'
import { CHECKING, recheckAll, useRecheck, useUnmetNeed } from './needs'
import { readOptions } from './options'
import { hasSetup, SetupButton, type SetupNeed } from './SetupButton'
import { useSourceState, useWatchedSourceState } from './source'
import { useOptionsPopover } from './useOptionsPopover'
import { useRemoval } from './useRemoval'
import { WidgetState } from './WidgetState'

type WidgetBoxProps<O, R, C> = {
  definition: WidgetDefinition<O, R, C>
  /** The id it is stored under, which its Options button opens its options by. */
  id?: string
  /** What is stored for this Widget, which may be missing or wrong; the definition reads it. */
  options: unknown
  page: PageValues
  size?: WidgetSize
  slot?: Slot
}

/** O on its own: not a held key, and not with a modifier (those are the browser's). */
const isOptionsKey = (event: KeyboardEvent) =>
  event.key === 'o' &&
  !event.repeat &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey

/** Delete, or Backspace, which is what a Mac calls the Delete key: not held, not with a modifier. */
const isRemoveKey = (event: KeyboardEvent) =>
  (event.key === 'Delete' || event.key === 'Backspace') &&
  !event.repeat &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey

/** A Widget's natural content and edit frame, aligned to its Slot's side. */
export function Box({
  children,
  id,
  label,
  name,
  optionsLabel,
  placedId,
  removeLabel,
  size = 'M',
  slot = 'middle-centre',
  widget,
}: {
  children?: ComponentChildren
  /** Gives the box an Options button. Not for a Widget that has no options to open. */
  id?: string
  /**
   * What the frame draws in edit mode, if not `name`; null for none, for a box whose content
   * says what it is already.
   */
  label?: string | null
  /** What people call it, such as "Clock" or "Weather, Victoria": read out, and drawn in edit mode. */
  name: string
  /**
   * What the Options button is called: "Weather options", the Widget's type and not its summary,
   * as the button is read inside the box's group, which has the full name. By default the box's.
   */
  optionsLabel?: string
  /** The id a box with no `id` of its own is stored under, for removal. */
  placedId?: string
  /** What the remove button is called, on the same terms as `optionsLabel`: "Remove Weather". */
  removeLabel?: string
  size?: WidgetSize
  slot?: Slot
  widget: string
}) {
  const { editing } = useEditMode()
  const options = useOptionsPopover()
  const removal = useRemoval()
  const optionsId = editing && options.available ? id : undefined
  const removeId = editing && removal.available ? (id ?? placedId) : undefined
  const fixed = FIXED_REM[widget]
  const frame = editing
    ? {
        onKeyDown:
          optionsId === undefined && removeId === undefined
            ? undefined
            : (event: KeyboardEvent) => {
                const own =
                  event.target === event.currentTarget ||
                  (event.target instanceof Element &&
                    event.target.closest('.widget-box__options, .widget-box__remove') !== null)
                if (!own) return
                if (optionsId !== undefined && isOptionsKey(event)) {
                  event.preventDefault()
                  options.toggle(optionsId)
                } else if (removeId !== undefined && isRemoveKey(event)) {
                  event.preventDefault()
                  removal.remove(removeId)
                }
              },
        tabIndex: 0,
      }
    : {}
  return (
    <div
      aria-label={name}
      class="widget-box"
      // What a callout points at (see onboarding/target): a Widget by its type.
      data-callout-target={`widget:${widget}`}
      data-size={size}
      data-slot={slot}
      data-widget={widget}
      data-widget-id={id ?? placedId}
      role="group"
      style={
        {
          '--widget-size': SCALE[size],
          ...(fixed && {
            containerType: 'size',
            height: `calc(${fixed.height}rem * var(--widget-size))`,
            width: `calc(${fixed.width}rem * var(--widget-size))`,
          }),
        } as JSX.CSSProperties
      }
      {...frame}
    >
      {children}
      {optionsId !== undefined && (
        <button
          aria-expanded={options.openId === optionsId}
          aria-haspopup="dialog"
          aria-label={optionsLabel ?? `${name} options`}
          class="widget-box__options"
          // What a callout points at (see onboarding/target).
          data-callout-target="options"
          // Opens and closes the popover itself, so pressing it isn't a click outside.
          data-popover-toggle
          onClick={() => options.toggle(optionsId)}
          title="Options (O)"
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="14"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            viewBox="0 0 24 24"
            width="14"
          >
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
            <circle cx="16" cy="7" r="2" />
            <circle cx="8" cy="17" r="2" />
          </svg>
        </button>
      )}
      {removeId !== undefined && (
        <button
          aria-label={removeLabel ?? `Remove ${name}`}
          class="widget-box__remove"
          onClick={() => removal.remove(removeId)}
          title="Remove (Delete)"
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="14"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            viewBox="0 0 24 24"
            width="14"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
      {editing && label !== null && (
        <span aria-hidden="true" class="widget-box__name">
          {label ?? name}
        </span>
      )}
    </div>
  )
}

/**
 * How long a Widget with no reading waits before it says it is loading. A reading is usually
 * cached, and read in a few milliseconds, so a new tab never flashes "Loading" before it.
 */
export const LOADING_DELAY_MS = 400

/** Whether the tab is in view. A tab nobody is looking at checks nothing, so waits for nothing. */
function useVisible(): boolean {
  const [visible, setVisible] = useState(!document.hidden)
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    // It may have changed between the first render and now.
    update()
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

/**
 * Whether `waiting` has been true for `ms` for this `token`. Starts again when it goes false
 * and again, or the token changes, so a new reading asked for waits as long as the first did.
 */
function useWaited(waiting: boolean, token: string, ms: number): boolean {
  const [waitedFor, setWaitedFor] = useState<string | null>(null)
  useEffect(() => {
    if (!waiting) {
      setWaitedFor(null)
      return
    }
    const timer = setTimeout(() => setWaitedFor(token), ms)
    return () => clearTimeout(timer)
  }, [waiting, token, ms])
  return waiting && waitedFor === token
}

type SourcedViewProps<O, R, C> = {
  cells: Cells
  id?: string
  messages: StateMessages | undefined
  name: string
  needs: WidgetDefinition<O, R, C>['needs']
  options: O
  page: PageValues
  size: WidgetSize
  slot: Slot
  source: WidgetSource<O, R, C>
  View: WidgetDefinition<O, R, C>['View']
}

/**
 * Runs the Widget's source and draws its View with the reading, or, while there is none, what
 * the box says instead: nothing for the first 400 ms of loading (a cached reading has come by
 * then), then "loading"; at once "failed" (the fetch failed and nothing cached is recent
 * enough to show) or "off" (the photo manifest switched the source off). A reading, even a stale
 * one inside the source's limit, is drawn silently. A component of its own so that none of this
 * starts before the needs are met: hooks cannot be called conditionally, but a component can be
 * left out.
 */
function SourcedView<O, R, C>({
  cells,
  id,
  messages,
  name,
  needs,
  options,
  page,
  size,
  slot,
  source,
  View,
}: SourcedViewProps<O, R, C>) {
  if (source.kind === 'watched') {
    return (
      <WatchedSourcedView
        cells={cells}
        id={id}
        messages={messages}
        name={name}
        needs={needs}
        options={options}
        page={page}
        size={size}
        slot={slot}
        source={source}
        View={View}
      />
    )
  }
  return (
    <TimedSourcedView
      cells={cells}
      messages={messages}
      name={name}
      options={options}
      page={page}
      size={size}
      slot={slot}
      source={source}
      View={View}
    />
  )
}

type TimedSourcedViewProps<O, R, C> = Omit<SourcedViewProps<O, R, C>, 'needs'> & {
  source: TimedWidgetSource<O, R, C>
}

function TimedSourcedView<O, R, C>({
  cells,
  messages,
  name,
  options,
  page,
  size,
  slot,
  source,
  View,
}: TimedSourcedViewProps<O, R, C>) {
  const { context, query } = source.useQuery(options)
  const { reading, status } = useSourceState(source.source, query)
  // Only time in view counts: a tab opened in the background has not started loading, as far as
  // anyone can tell, and must not flash "Loading" when it is looked at.
  const visible = useVisible()
  const waited = useWaited(status === 'loading' && visible, query?.key ?? '', LOADING_DELAY_MS)
  if (status === 'ready') {
    // `ready` is a reading to show; the check keeps the types honest.
    return reading === null ? null : (
      <View
        cells={cells}
        context={context}
        options={options}
        page={page}
        reading={reading}
        size={size}
        slot={slot}
      />
    )
  }
  if (status === 'loading' && !waited) return null
  return <WidgetState messages={messages} name={name} state={status} />
}

type WatchedSourcedViewProps<O, R, C> = Omit<SourcedViewProps<O, R, C>, 'source'> & {
  source: { kind: 'watched'; source: import('./source').WatchedSource<R, O> }
}

function WatchedSourcedView<O, R, C>({
  cells,
  id,
  messages,
  name,
  needs,
  options,
  page,
  size,
  slot,
  source,
  View,
}: WatchedSourcedViewProps<O, R, C>) {
  const state = useWatchedSourceState(source.source, options)
  const visible = useVisible()
  const waited = useWaited(state.status === 'loading' && visible, 'watched', LOADING_DELAY_MS)
  if (state.status === 'needs') {
    const need = needs?.find((candidate) => candidate.id === state.need)
    if (need && hasSetup(need)) {
      return (
        <SetupButton
          id={id}
          name={name}
          need={need}
          onAsked={() => {
            state.refresh()
            recheckAll()
          }}
        />
      )
    }
    return <WidgetState messages={messages} name={name} state="failed" />
  }
  if (state.status === 'ready') {
    return state.reading === null ? null : (
      <View
        cells={cells}
        context={undefined as C}
        options={options}
        page={page}
        reading={state.reading}
        size={size}
        slot={slot}
      />
    )
  }
  if (state.status === 'loading' && !waited) return null
  return <WidgetState messages={messages} name={name} state={state.status} />
}

/**
 * Draws a Widget in its box in a Slot: its View, with its options read from what is stored
 * and the page's values. The box is always there, because it is the Widget's place; what is
 * in it is nothing while its needs are first checked, and while one is unmet that has no words
 * or action; if it has them, the setup button (see `SetupButton`), in and out of edit mode. Once
 * drawn, a Widget or its button stays drawn while the needs are checked again. A Widget with a source has it run
 * once every need is met, and its View is drawn only with a reading; without one the box says
 * why (loading, failed or switched off: see `SourcedView`), in the same place and size.
 */
export function WidgetBox<O, R, C>({
  definition,
  id,
  options,
  page,
  size = 'M',
  slot = 'middle-centre',
}: WidgetBoxProps<O, R, C>) {
  return (
    <Box
      id={id}
      name={accessibleName(definition, readOptions(definition, options))}
      optionsLabel={`${definition.name} options`}
      removeLabel={`Remove ${definition.name}`}
      size={size}
      slot={slot}
      widget={definition.type}
    >
      <Contents
        cells={definition.sizes.M}
        definition={definition}
        id={id}
        options={options}
        page={page}
        size={size}
        slot={slot}
      />
    </Box>
  )
}

/** What the box last drew from its needs: the View, a setup button for a need, or nothing. */
type Drawn<O> = 'nothing' | 'view' | SetupNeed<O>

/** What goes in the box. A component of its own, so that the box does not wait for its hooks. */
function Contents<O, R, C>({
  cells,
  definition,
  id,
  options,
  page,
  size,
  slot,
}: WidgetBoxProps<O, R, C> & {
  cells: Cells
  size: WidgetSize
  slot: Slot
}) {
  const { messages, name, source, View } = definition
  const read = readOptions(definition, options)
  // The needs are asked again, with the options unchanged, when a setup button has asked the
  // browser for something, by any Widget (`recheckAll`), and when the browser says a permission changed.
  const [rechecks, recheck] = useRecheck(Boolean(definition.needs?.length))
  const unmet = useUnmetNeed(definition.needs, read, rechecks)
  const popover = useOptionsPopover()

  // What was drawn stays while the needs are checked again, so an edit does not make a Widget
  // vanish and start over, and a setup button asked about does not blink or lose focus. Only an
  // answer, or a first check, changes it.
  const last = useRef<Drawn<O>>('nothing')
  const drawn: Drawn<O> =
    unmet === CHECKING
      ? last.current
      : unmet === null
        ? 'view'
        : hasSetup(unmet)
          ? unmet
          : 'nothing'
  last.current = drawn

  // When what a button asked the browser for is given and the next need is an option, the options
  // open at it at once, rather than leaving a second press for it.
  const [asked, setAsked] = useState<string | null>(null)
  const { open } = popover
  useEffect(() => {
    if (asked === null || unmet === CHECKING) return
    setAsked(null)
    if (unmet !== null && unmet.id !== asked && unmet.action?.kind === 'option' && id) {
      open(id, unmet.action.option)
    }
  }, [asked, id, open, unmet])

  if (drawn === 'nothing') return null
  if (drawn !== 'view') {
    return (
      <SetupButton
        id={id}
        name={name}
        need={drawn}
        onAsked={() => {
          setAsked(drawn.id)
          // This Widget for certain, and every other that is watching: what is allowed here
          // may be what another Widget was waiting on.
          recheck()
          recheckAll()
        }}
      />
    )
  }
  if (source) {
    return (
      <SourcedView
        cells={cells}
        id={id}
        messages={messages}
        name={name}
        needs={definition.needs}
        options={read}
        page={page}
        size={size}
        slot={slot}
        source={source}
        View={View}
      />
    )
  }
  // No source, so no reading or context: they are the `undefined` that `R` and `C` default to.
  const props = { cells, options: read, page, size, slot } as WidgetViewProps<O, R, C>
  return <View {...props} />
}
