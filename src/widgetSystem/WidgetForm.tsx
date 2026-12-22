import type { ComponentProps } from 'preact'

import { Choice } from './controls/Choice'
import type { WidgetSize } from './definition'
import { OptionsForm } from './OptionsForm'

type WidgetFormProps = ComponentProps<typeof OptionsForm> & {
  /** Without it there is no Size to choose. */
  onSizeChange?: (size: WidgetSize) => void
  size?: WidgetSize
}

/** All there is to choose for a Widget, in its popover and in the settings: its options, and its size. */
export function WidgetForm({ onSizeChange, size = 'M', ...form }: WidgetFormProps) {
  return (
    <>
      <OptionsForm {...form} />
      {onSizeChange && (
        <Choice<WidgetSize>
          choices={[
            { label: 'Small', value: 'S' },
            { label: 'Medium', value: 'M' },
            { label: 'Large', value: 'L' },
          ]}
          disabled={form.disabled}
          label="Size"
          onChange={onSizeChange}
          value={size}
        />
      )}
    </>
  )
}
