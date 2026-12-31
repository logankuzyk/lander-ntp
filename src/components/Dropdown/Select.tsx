import type { ComponentChildren } from 'preact'

import { Dropdown } from './Dropdown'

type SelectProps<T extends string> = {
  /** Shows the value but does not open. */
  describedBy?: string
  disabled?: boolean
  emptyContent?: ComponentChildren
  labelId: string
  onChange: (value: T) => void
  onOpen?: () => void
  options: readonly (readonly [T, string, number?, string?])[]
  value: T
  valueLabel?: (value: T) => string | undefined
}

/** Pick one option. The menu closes on a choice. */
export function Select<T extends string>({
  describedBy,
  disabled,
  emptyContent,
  labelId,
  onChange,
  onOpen,
  options,
  value,
  valueLabel,
}: SelectProps<T>) {
  const current = options.find(([id]) => id === value)?.[1] ?? valueLabel?.(value) ?? ''

  return (
    <Dropdown
      describedBy={describedBy}
      disabled={disabled}
      labelId={labelId}
      onOpen={onOpen}
      popup="listbox"
      value={current}
    >
      {(close) => (
        <>
          {emptyContent}
          {options.map(([id, text, depth, reason]) => (
            <button
              aria-disabled={reason ? 'true' : undefined}
              aria-selected={id === value}
              class="dropdown__option"
              disabled={Boolean(reason)}
              key={id}
              onClick={() => {
                if (id !== value) onChange(id)
                close()
              }}
              role="option"
              style={depth ? { paddingInlineStart: `calc(0.5rem + ${depth * 16}px)` } : undefined}
              tabIndex={-1}
              type="button"
            >
              {reason ? `${text} — ${reason}` : text}
              {id === value && (
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="14"
                  stroke="currentColor"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2.5"
                  viewBox="0 0 24 24"
                  width="14"
                >
                  <path d="M5 12l5 5 9-10" />
                </svg>
              )}
            </button>
          ))}
        </>
      )}
    </Dropdown>
  )
}
