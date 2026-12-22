import type { ComponentChildren } from 'preact'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import { AddMenu } from '@/components/AddMenu/AddMenu'
import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { moved } from '@/components/Slots/keyAnnouncements'
import {
  type CanTake,
  fromTop,
  nearestWithRoom,
  othersIn,
  type Place,
  placeOf,
  placesIn,
} from '@/components/Slots/place'
import { type Layout, type Slot, SLOTS } from '@/layout/slots'
import { slotName } from '@/layout/slots/names'
import type { HasRoom } from '@/layout/slots/ops'
import { readingOrder } from '@/layout/slots/readingOrder'
import { Choice } from '@/widgetSystem/controls/Choice'
import type { PageValueName, PageValues } from '@/widgetSystem/definition'
import { listNames, type RowName } from '@/widgetSystem/name'
import { useWidgetChanges } from '@/widgetSystem/useWidgetChanges'
import { WidgetForm } from '@/widgetSystem/WidgetForm'

export type WidgetsSectionProps = {
  /** Saves the whole Layout (`useLayout`'s `commit`), once for each change made. */
  commit: (next: Layout) => Promise<unknown> | void
  /** Whether a Slot has room for a new Widget. */
  hasRoom?: HasRoom
  layout: Layout
  /** Whether the stored Layout has arrived: until it has, there is nothing to list. */
  loaded: boolean
  /** A page-wide value changed (the shared 24-hour switch). */
  onPageValueChange: <N extends PageValueName>(name: N, value: PageValues[N]) => void
  /** Removes a Widget and offers to put it back, as its × on the page does. */
  onRemove: (id: string) => void
  page: PageValues
  /** Whether the settings that own page-wide values may be changed. */
  pageValuesDisabled?: boolean
  /** Which Slots have room for a Widget that is on the page. */
  roomToMove: (layout: Layout, id: string) => CanTake
}

/** How long after a save has been answered the page may still draw what came of it. */
const SETTLE_MS = 100

/** What in a row had focus when it moved, to give it back. */
type Part = 'down' | 'position' | 'up'

/**
 * The Bottom bar's Edit button from here: it closes the panel and enters edit mode. It changes no
 * setting, so it works on a Layout that cannot be changed too, as the Bottom bar's does.
 */
export function ArrangeButton({ onClose }: { onClose: () => void }) {
  const { enter } = useEditMode()

  return (
    <button
      class="settings__link"
      onClick={() => {
        enter()
        // The panel is about to go, with focus in it; the page's button reads Done now.
        document.querySelector<HTMLElement>('[data-edit-toggle]')?.focus()
        onClose()
      }}
      type="button"
    >
      Arrange them on the page
    </button>
  )
}

/**
 * The Widgets on the page, Slot by Slot as the eye goes over them. Each row opens to the form its
 * popover has, one at a time, with where it is on the page and Remove, and a change is saved as it
 * is made there. At the foot, Add offers what the Add menu does, and opens the new Widget's row.
 */
export function WidgetsSection({
  commit,
  hasRoom,
  layout,
  loaded,
  onPageValueChange,
  onRemove,
  page,
  pageValuesDisabled = false,
  roomToMove,
}: WidgetsSectionProps) {
  const { canChange } = useEditMode()
  const { changeOptions, changePlace, changeSize } = useWidgetChanges({
    canChange,
    commit,
    layout,
    loaded,
  })
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [said, setSaid] = useState('')

  // A row that moves is moved in the document, or is a new one under another heading, and focus does
  // not go with it. It is given back once the Layout has been drawn as it is now, and once more if
  // the save is then refused, which puts the row back.
  const list = useRef<HTMLDivElement>(null)
  const refocus = useRef<{ id: string; isSettled: boolean; part: Part } | null>(null)
  useLayoutEffect(() => {
    const wanted = refocus.current
    if (!wanted) return
    if (wanted.isSettled) refocus.current = null
    if (document.activeElement !== document.body) return
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-widget-row]') ?? [])].find(
      ({ dataset }) => dataset.widgetRow === wanted.id,
    )
    row?.querySelector<HTMLElement>(`[data-part='${wanted.part}'] button`)?.focus()
  }, [layout])

  const moveTo = (id: string, place: Place, part: Part) => {
    const saving = changePlace(id, place, () => roomToMove(layout, id)(place.slot, place.index))
    if (!saving) return
    const wanted = { id, isSettled: false, part }
    refocus.current = wanted
    void saving.then(() => {
      // The Layout it leaves is drawn next, if it is not already.
      wanted.isSettled = true
      setTimeout(() => {
        if (refocus.current === wanted) refocus.current = null
      }, SETTLE_MS)
    })
    setSaid(moved({ slot: place.slot, ...fromTop(layout, id, place) }))
  }

  if (!loaded) return null

  const widgets = readingOrder(layout)
  const names = listNames(layout, widgets)

  return (
    <div class="settings__widgets" ref={list}>
      {!canChange && <p class="settings__note">{READ_ONLY_UPDATE_NOTE}</p>}
      {widgets.length === 0 && <p class="settings__note">There are no widgets on the page.</p>}
      {SLOTS.map((slot) => {
        const stack = widgets.filter(({ placed }) => placed.slot === slot)
        return (
          stack.length > 0 && (
            <SlotGroup key={slot} title={slotName(slot)}>
              {stack.map((widget) => {
                const { placed } = widget
                return (
                  <Row
                    id={placed.id}
                    isOpen={openId === placed.id}
                    key={placed.id}
                    name={names.get(placed.id)!}
                    onToggle={() => setOpenId((was) => (was === placed.id ? null : placed.id))}
                  >
                    {widget.kind === 'known' && (
                      <WidgetForm
                        definition={widget.definition}
                        disabled={!canChange}
                        onChange={(next) => changeOptions(placed.id, next)}
                        onPageValueChange={onPageValueChange}
                        onSizeChange={(size) => changeSize(placed.id, size)}
                        options={placed.options}
                        page={page}
                        pageValuesDisabled={pageValuesDisabled}
                        size={placed.size}
                      />
                    )}
                    <Placing
                      disabled={!canChange}
                      id={placed.id}
                      layout={layout}
                      onMove={(place, part) => moveTo(placed.id, place, part)}
                      onRemove={() => onRemove(placed.id)}
                      roomToMove={roomToMove}
                    />
                  </Row>
                )
              })}
            </SlotGroup>
          )
        )
      })}
      <AddMenu
        hasRoom={hasRoom}
        inList
        layout={layout}
        loaded={loaded}
        onAdded={setOpenId}
        onCommit={commit}
        onOpenChange={setAdding}
        open={adding}
      />
      {/* Where a Widget has got to, to people who cannot see it move. */}
      <p aria-live="polite" class="visually-hidden">
        {said}
      </p>
    </div>
  )
}

function SlotGroup({ children, title }: { children: ComponentChildren; title: string }) {
  const titleId = useId()
  return (
    <section>
      <h3 id={titleId}>{title}</h3>
      <ul aria-labelledby={titleId} class="widget-list">
        {children}
      </ul>
    </section>
  )
}

const RowText = ({ name: { name, summary } }: { name: RowName }) => (
  <>
    <span class="widget-list__name">{name}</span>
    {/* The comma is for a screen reader, which reads the two as one. */}
    {summary && <span class="visually-hidden">, </span>}
    {summary && <span class="widget-list__summary">{summary}</span>}
  </>
)

/** Where a Widget is, and taking it off the page: what dragging and × are for there. */
function Placing({
  disabled,
  id,
  layout,
  onMove,
  onRemove,
  roomToMove,
}: {
  disabled: boolean
  id: string
  layout: Layout
  onMove: (place: Place, part: Part) => void
  onRemove: () => void
  roomToMove: WidgetsSectionProps['roomToMove']
}) {
  const place = placeOf(layout, id)
  // Measured on the page, so only when what is there has changed.
  const { full, takes } = useMemo(() => {
    const takes = roomToMove(layout, id)
    const full = Object.fromEntries(
      SLOTS.filter((slot) => !takes(slot)).map((slot) => [slot, 'no room']),
    ) as Partial<Record<Slot, string>>
    return { full, takes }
  }, [id, layout, roomToMove])
  if (!place) return null

  // As the stack is seen, so that up is up in a bottom Slot, which is stored from its foot.
  const places = placesIn(layout, id, place.slot)
  const at = places.findIndex(({ index }) => index === place.index)
  const step = (part: 'down' | 'up', label: string, to: Place | undefined) => (
    <span data-part={part}>
      <button
        // Not `disabled` at the end it has got to, which would take focus off it.
        aria-disabled={!to || undefined}
        class="settings__button"
        disabled={disabled}
        onClick={() => {
          if (to) onMove(to, part)
        }}
        type="button"
      >
        {label}
      </button>
    </span>
  )
  return (
    <>
      <div data-part="position">
        <Choice<Slot>
          choices={SLOTS.map((slot) => ({ label: slotName(slot), value: slot }))}
          disabled={disabled}
          disabledReasons={full}
          label="Position"
          onChange={(slot) => {
            const others = othersIn(layout, id, slot)
            const last = { index: others, slot }
            onMove(nearestWithRoom(takes, last, others) ?? last, 'position')
          }}
          value={place.slot}
        />
      </div>
      <div class="widget-list__actions">
        {step('up', 'Move up', places[at - 1])}
        {step('down', 'Move down', places[at + 1])}
        <button class="settings__button" disabled={disabled} onClick={onRemove} type="button">
          Remove
        </button>
      </div>
    </>
  )
}

function Row({
  children,
  id,
  isOpen,
  name,
  onToggle,
}: {
  children: ComponentChildren
  id: string
  isOpen: boolean
  name: RowName
  onToggle: () => void
}) {
  const formId = useId()
  const row = useRef<HTMLLIElement>(null)
  // What opened may be below the part of the section in view.
  useEffect(() => {
    if (isOpen) row.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isOpen])

  return (
    <li class="widget-list__item" data-widget-row={id} ref={row}>
      <button
        aria-controls={isOpen ? formId : undefined}
        aria-expanded={isOpen}
        class="widget-list__row"
        onClick={onToggle}
        type="button"
      >
        <RowText name={name} />
        <svg
          aria-hidden="true"
          class="widget-list__chevron"
          fill="none"
          height="14"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          viewBox="0 0 24 24"
          width="14"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {isOpen && (
        <div class="widget-list__form" id={formId}>
          {children}
        </div>
      )}
    </li>
  )
}
