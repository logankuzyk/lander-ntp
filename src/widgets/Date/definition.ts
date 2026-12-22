import { h } from 'preact'

import type { WidgetDefinition, WidgetViewProps } from '@/widgetSystem/definition'

import { Date, type DateLook } from './Date'
import { type DateFormat, firstDayOfWeek, type WeekStart } from './dateParts'

export type DateOptions = {
  bold: boolean
  format: DateFormat
  look: DateLook
  showYear: boolean
  weekNumbers: boolean
  weekStartsOn: WeekStart
}

const LOOKS = [
  { label: 'Line', value: 'line' },
  { label: 'Day card', value: 'card' },
  { label: 'Week', value: 'week' },
  { label: 'Month', value: 'month' },
] as const

/** Only these two draw weeks, so only they have anything to choose about them. */
const drawsWeeks = ({ look }: Record<string, unknown>) => look === 'week' || look === 'month'

function DateView({ options }: WidgetViewProps<DateOptions>) {
  return h(Date, options)
}

export const dateDefinition: WidgetDefinition<DateOptions> = {
  details: ({ look }) => LOOKS.find(({ value }) => value === look)?.label,
  name: 'Date',
  options: [
    { choices: LOOKS, control: 'choice', default: 'line', id: 'look', label: 'Look' },
    {
      choices: [
        { label: 'Short', value: 'short' },
        { label: 'Long', value: 'long' },
      ],
      control: 'choice',
      default: 'short',
      id: 'format',
      label: 'Format',
    },
    {
      control: 'switch',
      default: false,
      id: 'showYear',
      label: 'Show year',
      // A week is seven days and no month or year.
      when: ({ look }) => look !== 'week',
    },
    {
      choices: [
        { label: 'Monday', value: 'monday' },
        { label: 'Sunday', value: 'sunday' },
      ],
      control: 'choice',
      default: () => firstDayOfWeek(),
      id: 'weekStartsOn',
      label: 'Week starts on',
      when: drawsWeeks,
    },
    {
      control: 'switch',
      default: false,
      id: 'weekNumbers',
      label: 'Week numbers',
      when: drawsWeeks,
    },
    { control: 'switch', default: true, id: 'bold', label: 'Bold' },
  ],
  type: 'date',
  View: DateView,
}
