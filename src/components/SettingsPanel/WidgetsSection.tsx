import type { ComponentChildren } from 'preact'
import { useEffect, useId, useRef, useState } from 'preact/hooks'

import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { type Layout, SLOTS } from '@/layout/slots'
import { slotName } from '@/layout/slots/names'
import { readingOrder } from '@/layout/slots/readingOrder'
import type { PageValueName, PageValues } from '@/widgetSystem/definition'
import { listNames, type RowName } from '@/widgetSystem/name'
import { useWidgetChanges } from '@/widgetSystem/useWidgetChanges'
import { WidgetForm } from '@/widgetSystem/WidgetForm'

export type WidgetsSectionProps = {
  /** Saves the whole Layout (`useLayout`'s `commit`), once for each change made. */
  commit: (next: Layout) => Promise<unknown> | void
  layout: Layout
  /** Whether the stored Layout has arrived: until it has, there is nothing to list. */
  loaded: boolean
  /** A page-wide value changed (the shared 24-hour switch). */
  onPageValueChange: <N extends PageValueName>(name: N, value: PageValues[N]) => void
  page: PageValues
  /** Whether the settings that own page-wide values may be changed. */
  pageValuesDisabled?: boolean
}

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
 * popover has, one at a time, and a change is saved as it is made there.
 */
export function WidgetsSection({
  commit,
  layout,
  loaded,
  onPageValueChange,
  page,
  pageValuesDisabled = false,
}: WidgetsSectionProps) {
  const { canChange } = useEditMode()
  const { changeOptions, changeSize } = useWidgetChanges({ canChange, commit, layout, loaded })
  const [openId, setOpenId] = useState<string | null>(null)
  if (!loaded) return null

  const widgets = readingOrder(layout)
  const names = listNames(layout, widgets)

  return (
    <>
      {!canChange && <p class="settings__note">{READ_ONLY_UPDATE_NOTE}</p>}
      {widgets.length === 0 && <p class="settings__note">There are no widgets on the page.</p>}
      {SLOTS.map((slot) => {
        const stack = widgets.filter(({ placed }) => placed.slot === slot)
        return (
          stack.length > 0 && (
            <SlotGroup key={slot} title={slotName(slot)}>
              {stack.map((widget) => {
                const { placed } = widget
                const name = names.get(placed.id)!
                if (widget.kind !== 'known') return <UnknownRow key={placed.id} name={name} />
                return (
                  <Row
                    isOpen={openId === placed.id}
                    key={placed.id}
                    name={name}
                    onToggle={() => setOpenId((was) => (was === placed.id ? null : placed.id))}
                  >
                    <WidgetForm
                      cells={widget.definition.sizes.M}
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
                  </Row>
                )
              })}
            </SlotGroup>
          )
        )
      })}
    </>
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

function Row({
  children,
  isOpen,
  name,
  onToggle,
}: {
  children: ComponentChildren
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
    <li class="widget-list__item" ref={row}>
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

/** A Widget a newer version added: it is on the page, and nothing about it can be read here. */
const UnknownRow = ({ name }: { name: RowName }) => (
  <li class="widget-list__item">
    <div class="widget-list__row widget-list__row--unknown">
      <RowText name={name} />
    </div>
  </li>
)
