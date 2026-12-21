import { h } from 'preact'

import type { WidgetDefinition, WidgetViewProps } from '@/widgetSystem/definition'

import { AnalogClock } from './AnalogClock'

export type AnalogClockOptions = {
  face: 'minimal' | 'numerals' | 'ticks'
  showDate: boolean
  showSeconds: boolean
}

function AnalogClockView({ options, page }: WidgetViewProps<AnalogClockOptions>) {
  return h(AnalogClock, { ...options, hour12: page.hour12 })
}

export const analogClockDefinition: WidgetDefinition<AnalogClockOptions> = {
  name: 'Analog clock',
  options: [
    {
      choices: [
        { label: 'Minimal', value: 'minimal' },
        { label: 'Ticks', value: 'ticks' },
        { label: 'Numerals', value: 'numerals' },
      ],
      control: 'choice',
      default: 'minimal',
      id: 'face',
      label: 'Face',
    },
    { control: 'switch', default: true, id: 'showSeconds', label: 'Seconds hand' },
    { control: 'switch', default: false, id: 'showDate', label: 'Date window' },
  ],
  sizes: { L: { h: 6, w: 6 }, M: { h: 4, w: 4 }, S: { h: 2, w: 2 } },
  type: 'analog-clock',
  View: AnalogClockView,
}
