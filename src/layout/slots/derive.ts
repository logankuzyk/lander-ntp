import type { Settings } from '@/settings/schema'
import { syncedShapes } from '@/sync/shapes'
import { unitFromSettings } from '@/widgets/Weather/units'

import { checkLayout } from './check'
import type { Layout, LayoutWidget, WaitingOptions } from './types'

/** Fixed, so that every device works out the same Layout from the same settings. */
export const DERIVED_IDS = { clock: 'clock000', weather: 'weather0' } as const

export function deriveLayout(settings: Settings): Layout {
  const widgets: LayoutWidget[] = []
  const waiting: WaitingOptions = {}
  const clock = { showDate: settings.clock.showDate, showSeconds: settings.clock.showSeconds }
  const weather = structuredClone({
    fields: settings.weather.fields,
    followDevice: settings.weather.followDevice,
    place: settings.weather.place,
    unit: unitFromSettings(settings.weather),
  })

  if (settings.clock.enabled) {
    widgets.push(
      checkLayout({
        v: syncedShapes.layout.version,
        widgets: [{ id: DERIVED_IDS.clock, options: clock, slot: 'middle-centre', type: 'clock' }],
      }).widgets[0]!,
    )
  } else waiting.clock = clock

  if (settings.weather.enabled) {
    widgets.push(
      checkLayout({
        v: syncedShapes.layout.version,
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
