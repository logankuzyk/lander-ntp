import { h } from 'preact'

import type { WidgetDefinition, WidgetViewProps } from '@/widgetSystem/definition'

import { AnalogClock } from './AnalogClock'

export type AnalogClockOptions = {
  face: 'minimal' | 'numerals' | 'ticks'
  showDate: boolean
  showSeconds: boolean
}

const FACES = [
  { label: 'Minimal', value: 'minimal' },
  { label: 'Ticks', value: 'ticks' },
  { label: 'Numerals', value: 'numerals' },
] as const

function AnalogClockView({ options, page }: WidgetViewProps<AnalogClockOptions>) {
  return h(AnalogClock, { ...options, hour12: page.hour12 })
}

export const analogClockDefinition: WidgetDefinition<AnalogClockOptions> = {
  details: ({ face }) => FACES.find(({ value }) => value === face)?.label,
  name: 'Analog clock',
  options: [
    {
      choices: FACES,
      control: 'choice',
      default: 'minimal',
      id: 'face',
      label: 'Face',
    },
    { control: 'switch', default: true, id: 'showSeconds', label: 'Seconds hand' },
    { control: 'switch', default: false, id: 'showDate', label: 'Date window' },
  ],
  // Even sizes centre the dial on the Grid; the 1 by 1 Smallest still scales to its box.
  sizes: { L: { h: 4, w: 4 }, M: { h: 2, w: 2 }, S: { h: 1, w: 1 } },
  type: 'analog-clock',
  View: AnalogClockView,
}
