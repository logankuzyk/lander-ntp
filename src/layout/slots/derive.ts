import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { unitFromSettings } from '@/widgets/Weather/units'

import { DERIVED_IDS } from '../derive'
import type { WaitingOptions } from '../types'
import { checkLayout } from './check'
import type { Layout, LayoutWidget } from './types'

export function deriveLayout(settings: Settings): Layout {
  const widgets: LayoutWidget[] = []
  const waiting: WaitingOptions = {}
  const clock = { showDate: settings.clock.showDate, showSeconds: settings.clock.showSeconds }
  const weather = structuredClone({
    fields: settings.weather.fields,
    followDevice: settings.weather.followDevice,
    place: settings.weather.place,
    unit: unitFromSettings(
      settings.weather.enabled,
      settings.weather.unit,
      DEFAULT_SETTINGS.weather.unit,
    ),
  })

  if (settings.clock.enabled) {
    widgets.push(
      checkLayout({
        v: 2,
        widgets: [{ id: DERIVED_IDS.clock, options: clock, slot: 'middle-centre', type: 'clock' }],
      }).widgets[0]!,
    )
  } else waiting.clock = clock

  if (settings.weather.enabled) {
    widgets.push(
      checkLayout({
        v: 2,
        widgets: [
          { id: DERIVED_IDS.weather, options: weather, slot: 'top-right', type: 'weather' },
        ],
      }).widgets[0]!,
    )
  } else waiting.weather = weather

  return {
    extra: {},
    readOnly: false,
    ...(Object.keys(waiting).length === 0 ? {} : { waiting }),
    widgets,
  }
}
