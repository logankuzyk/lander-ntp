import type { Decorator } from '@storybook/preact-vite'

import type { Slot } from '@/layout/slots'
import type { WidgetSize } from '@/widgetSystem/definition'
import { Box } from '@/widgetSystem/WidgetBox'

/** A lone View gets the same natural box, page Size and alignment as the page. */
export const withBox: Decorator = (Story, context) => {
  const box = context.parameters.box as
    { size?: WidgetSize; slot?: Slot; type?: string } | undefined
  return (
    <Box name="Widget" size={box?.size} slot={box?.slot} widget={box?.type ?? 'story'}>
      <Story />
    </Box>
  )
}
