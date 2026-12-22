import { fireEvent, render, screen, within } from '@testing-library/preact'
import { describe, expect, it, vi } from 'vitest'

import { EditModeProvider, useEditMode } from '@/components/EditMode/useEditMode'
import { DEFAULT_SETTINGS, type Settings } from '@/settings/schema'
import { makePlace } from '@/test/fixtures'

import { SettingsPanel } from './SettingsPanel'

// Widgets are arranged on the page: their section has the way to edit mode, whatever it lists.

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  weather: { ...DEFAULT_SETTINGS.weather, enabled: true, place: makePlace() },
}

/** Says whether the page is in edit mode, as the Bottom bar's Edit button would. */
function Page({ onClose, readOnly = false }: { onClose: () => void; readOnly?: boolean }) {
  const { editing } = useEditMode()
  return (
    <>
      <button aria-pressed={editing} data-edit-toggle type="button">
        Edit mode
      </button>
      <SettingsPanel
        currentId={null}
        onChange={vi.fn()}
        onClose={onClose}
        photos={[]}
        readOnly={readOnly}
        settings={settings}
      />
    </>
  )
}

const open = (props: { readOnly?: boolean } = {}) => {
  const onClose = vi.fn()
  render(
    <EditModeProvider>
      <Page onClose={onClose} {...props} />
    </EditModeProvider>,
  )
  fireEvent.click(screen.getByRole('tab', { name: 'Widgets' }))
  return { onClose }
}

const panel = () => within(screen.getByRole('dialog', { name: 'Settings' }))

describe('SettingsPanel, the way to edit mode', () => {
  it('is at the top of Widgets', () => {
    open()

    const section = within(screen.getByRole('tabpanel', { name: 'Widgets' }))
    expect(section.getAllByRole('button')[0]?.textContent).toBe('Arrange them on the page')
  })

  it.each(['Background', 'General'])('is not in %s', (name) => {
    open()
    fireEvent.click(screen.getByRole('tab', { name }))

    expect(screen.queryByRole('button', { name: 'Arrange them on the page' })).toBeNull()
  })

  it('closes the panel and enters edit mode with the button', () => {
    const { onClose } = open()
    expect(screen.getByRole('button', { name: 'Edit mode' }).getAttribute('aria-pressed')).toBe(
      'false',
    )

    fireEvent.click(panel().getByRole('button', { name: 'Arrange them on the page' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Edit mode' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('leaves focus on the page button that now reads Done, not on the panel that closed', () => {
    open()

    fireEvent.click(panel().getByRole('button', { name: 'Arrange them on the page' }))

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit mode' }))
  })

  it('still lets the button be used when the settings are from a newer version', () => {
    // It changes no setting, so the fieldset that turns the others off does not hold it.
    const { onClose } = open({ readOnly: true })
    const edit = panel().getByRole('button', { name: 'Arrange them on the page' })

    expect(edit.closest('fieldset')).toBeNull()
    fireEvent.click(edit)

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Edit mode' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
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
