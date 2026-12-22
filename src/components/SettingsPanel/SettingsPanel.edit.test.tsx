import { fireEvent, render, screen, within } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { EditModeProvider } from '@/components/EditMode/useEditMode'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { makePlace } from '@/test/fixtures'

import { SettingsPanel } from './SettingsPanel'

// Widgets are arranged on the page, with its own Edit button.

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  weather: { ...DEFAULT_SETTINGS.weather, enabled: true, place: makePlace() },
}

const open = () => {
  render(
    <EditModeProvider>
      <SettingsPanel
        currentId={null}
        onChange={vi.fn()}
        onClose={vi.fn()}
        photos={[]}
        settings={settings}
      />
    </EditModeProvider>,
  )
  fireEvent.click(screen.getByRole('tab', { name: 'Widgets' }))
}

describe('SettingsPanel, the way to edit mode', () => {
  it('is not in the settings: it is the Edit button on the page', () => {
    open()
    expect(screen.queryByRole('button', { name: /arrange/i })).toBeNull()
  })

  it('has no section, switch or control for the Clock or the Weather, in the sections about the page', () => {
    open()

    for (const name of ['Background', 'General']) {
      fireEvent.click(screen.getByRole('tab', { name }))
      const section = within(screen.getByRole('tabpanel'))
      for (const label of [
        'Show clock',
        'Show weather',
        '24-hour time',
        'Show date',
        'Show seconds',
        'Units',
        'Place',
        'Search for a place',
      ]) {
        expect(section.queryByLabelText(label)).toBeNull()
      }
      expect(section.queryByRole('link', { name: /Open-Meteo/ })).toBeNull()
    }
    expect(screen.queryByRole('tab', { name: 'Clock' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Weather' })).toBeNull()
  })
})
