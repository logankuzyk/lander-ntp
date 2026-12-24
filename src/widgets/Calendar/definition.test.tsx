import { act, fireEvent, render, screen, within } from '@testing-library/preact'

import type { GoogleState } from '@/google/client'
import { googleWords as w } from '@/google/copy'
import { createFakeGoogle, makeConnection } from '@/google/fake'
import { defaultOptions, readOptions } from '@/widgetSystem/options'
import { OptionsForm } from '@/widgetSystem/OptionsForm'
import { WidgetBox } from '@/widgetSystem/WidgetBox'

import { EVENTS, STORY_NOW } from './CalendarStory'
import { calendarDefinition, type CalendarOptions, createCalendarDefinition } from './definition'

const HOME = makeConnection()
const WORK = makeConnection({ account: 'person@work.example', id: 'work' })
const PAGE = { hour12: false }
const main = (connection: string) => ({ calendar: 'primary', connection })
/** Several answers one after another, with a render between them. */
const settle = async () => {
  for (let round = 0; round < 5; round += 1) await act(async () => {})
}
type Fake = Parameters<typeof createFakeGoogle>[0]

const drawBox = async (fake: Fake, options: Partial<CalendarOptions> = {}) => {
  const made = createFakeGoogle({ events: EVENTS.few, ...fake })
  const definition = createCalendarDefinition(made.google, () => STORY_NOW)
  const view = render(
    <WidgetBox definition={definition} id="widget01" options={options} page={PAGE} />,
  )
  await settle()
  return { ...made, ...view }
}
const setup = () => document.querySelector('.widget-setup')
const events = () => screen.queryAllByRole('listitem').length

it('starts with its main calendar, three events, titles and Join', () => {
  expect(defaultOptions(calendarDefinition)).toEqual({
    atMost: '3',
    calendars: null,
    showJoin: true,
    showTitles: true,
  })
  expect(calendarDefinition).toMatchObject({ name: 'Google Calendar', type: 'calendar' })
})

it('keeps what a later version adds to a chosen calendar, and refuses what is none', () => {
  const calendars = [{ calendar: 'a', colour: 'red', connection: 'home' }]
  expect(readOptions(calendarDefinition, { calendars }).calendars).toEqual(calendars)
  expect(readOptions(calendarDefinition, { calendars: ['a'] }).calendars).toBeNull()
})

const REFUSED = { events: EVENTS.few }
it.each<[string, Partial<GoogleState>, Partial<CalendarOptions>, string | null]>([
  ['signed out', { connections: null, email: null, plan: null }, {}, 'Sign in to Lander'],
  ['free, with the Offer open', { isOnOffer: true, plan: 'off' }, {}, 'Needs Lander Plus. Upgrade'],
  ['free, with the Offer closed', { plan: 'off' }, {}, 'Needs Lander Plus'],
  [
    'lapsed, with the Offer open',
    { isOnOffer: true, plan: 'paused' },
    {},
    'Needs Lander Plus. Upgrade',
  ],
  ['lapsed, with the Offer closed', { plan: 'paused' }, {}, 'Needs Lander Plus'],
  ['not connected', { connections: [] }, {}, 'Connect a Google account'],
  ['connected, with nothing ticked', {}, { calendars: [] }, 'Choose calendars'],
  ['ticked in an account that is gone', {}, { calendars: [main('gone')] }, 'Choose calendars'],
  [
    'refused by its one account',
    { connections: [{ ...HOME, needsReconnect: true }] },
    {},
    'Reconnect your Google account',
  ],
  [
    'refused by both',
    { connections: [HOME, WORK].map((one) => ({ ...one, needsReconnect: true })) },
    { calendars: [main('home'), main('work')] },
    'Reconnect your Google account',
  ],
  [
    'refused by an account it does not use',
    { connections: [HOME, { ...WORK, needsReconnect: true }] },
    {},
    null,
  ],
  ['ready', {}, {}, null],
])('is drawn for someone %s', async (_name, state, options, label) => {
  await drawBox({ ...REFUSED, state }, options)
  expect(setup()?.getAttribute('aria-label') ?? null).toBe(label && `Google Calendar, ${label}`)
  expect(events()).toBe(label ? 0 : 3)
})

it('stays while one of its accounts has to be connected again, with a line that does it', async () => {
  const { calls } = await drawBox(
    { state: { connections: [HOME, { ...WORK, needsReconnect: true }] } },
    { calendars: [main('home'), main('work')] },
  )
  expect(events()).toBe(3)
  fireEvent.click(screen.getByRole('button', { name: 'Reconnect person@work.example' }))
  expect(calls.connect).toEqual(['widget01'])
})

it('asks the page to sign in, and for the upgrade', async () => {
  const heard = vi.fn()
  for (const name of ['lander:sign-in', 'lander:upgrade']) document.addEventListener(name, heard)
  await drawBox({ state: { connections: null, email: null, plan: null } })
  fireEvent.click(setup()!)
  expect(heard.mock.lastCall![0].type).toBe('lander:sign-in')
  document.body.innerHTML = ''
  await drawBox({ state: { isOnOffer: true, plan: 'off' } })
  fireEvent.click(setup()!)
  expect(heard.mock.lastCall![0]).toMatchObject({
    detail: { reason: 'calendar' },
    type: 'lander:upgrade',
  })
  for (const name of ['lander:sign-in', 'lander:upgrade']) document.removeEventListener(name, heard)
})

it('looks for a plan again with nothing on offer, and says when there is none', async () => {
  await drawBox({ state: { plan: 'off' } })
  fireEvent.click(setup()!)
  await settle()
  expect(setup()!.textContent).toContain(w('setup.plan.none'))
})

it('connects for this Widget, and says why it could not', async () => {
  const { calls } = await drawBox({
    connected: { error: 'unavailable', ok: false },
    state: { connections: [] },
  })
  fireEvent.click(setup()!)
  await settle()
  expect(calls.connect).toEqual(['widget01'])
  expect(setup()!.textContent).toContain('Google Calendar is not available now')
})

it('says that it cannot be reached, and that it is loading', async () => {
  vi.useFakeTimers()
  try {
    await drawBox({ events: null })
    expect(screen.getByRole('status').textContent).toContain('Can’t reach Google Calendar')
    document.body.innerHTML = ''
    await drawBox({ events: 'loading' })
    expect(screen.queryByRole('status')).toBeNull()
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)))
    expect(screen.getByRole('status').textContent).toContain('Loading your events')
  } finally {
    vi.useRealTimers()
  }
})

it('asks for a plan or a list that is not known, and says so when they cannot be had', async () => {
  const { google } = await drawBox({ events: null, state: { connections: null } })
  expect(screen.getByRole('status').textContent).toContain('Can’t reach Google Calendar')
  expect(google.state.connections).toBeNull()
})

describe('its options', () => {
  const drawForm = async (fake: Fake, options: Partial<CalendarOptions> = {}, disabled = false) => {
    const made = createFakeGoogle(fake)
    const definition = createCalendarDefinition(made.google)
    const onChange = vi.fn()
    const form = (stored: unknown) => (
      <OptionsForm
        definition={definition}
        disabled={disabled}
        focusOption="calendars"
        onChange={(next) => {
          onChange(next)
          view.rerender(form(next))
        }}
        onPageValueChange={() => {}}
        options={stored}
        page={PAGE}
        widgetId="widget01"
      />
    )
    const view = render(form(options))
    await settle()
    return { ...made, onChange, ...view }
  }
  const account = (name: string) => within(screen.getByRole('group', { name }))
  const ticked = () =>
    screen
      .getAllByRole<HTMLInputElement>('checkbox')
      .filter(({ checked, role }) => checked && role !== 'switch')
      .map((box) => box.closest('label')!.textContent)
  const last = (onChange: ReturnType<typeof vi.fn>) =>
    (onChange.mock.lastCall![0] as CalendarOptions).calendars

  it('groups the calendars by account, with the main one ticked', async () => {
    await drawForm({ state: { connections: [HOME, WORK] } })
    expect(account(HOME.account).getAllByRole('checkbox')).toHaveLength(3)
    expect(account(WORK.account).getAllByRole('checkbox')).toHaveLength(3)
    expect(ticked()).toEqual(['person@example.com'])
    // Never on the button that ends a Connection.
    expect(document.activeElement?.textContent).toBe('Calendars')
  })

  it('ticks others, by Connection and calendar and nothing else', async () => {
    const { onChange } = await drawForm({ state: { connections: [HOME, WORK] } })
    fireEvent.click(account(WORK.account).getByRole('checkbox', { name: 'Team' }))
    expect(last(onChange)).toEqual([
      main('home'),
      { calendar: 'team@example.com', connection: 'work' },
    ])
    fireEvent.click(account(HOME.account).getByRole('checkbox', { name: 'person@example.com' }))
    expect(last(onChange)).toEqual([{ calendar: 'team@example.com', connection: 'work' }])
    fireEvent.click(account(WORK.account).getByRole('checkbox', { name: 'Team' }))
    // Nothing ticked is not the same as nothing chosen yet.
    expect(last(onChange)).toEqual([])
  })

  it('takes no more than so many', async () => {
    const calendars = Array.from({ length: 21 }, (_, at) => ({
      id: `c${at}`,
      name: `Calendar ${at}`,
      primary: false,
    }))
    await drawForm(
      { calendars },
      { calendars: calendars.slice(0, 20).map(({ id }) => ({ calendar: id, connection: 'home' })) },
    )
    expect(screen.getByText('You can choose up to 20 calendars.')).toBeTruthy()
    const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name })
    expect(box('Calendar 20').disabled).toBe(true)
    fireEvent.click(box('Calendar 0'))
    expect(box('Calendar 20').disabled).toBe(false)
  })

  it('lets go of a calendar that is no longer there', async () => {
    const { onChange } = await drawForm(
      {},
      { calendars: [main('home'), { calendar: 'old', connection: 'home' }] },
    )
    fireEvent.click(screen.getByRole('checkbox', { name: 'A calendar that is no longer there' }))
    expect(last(onChange)).toEqual([main('home')])
  })

  it('says when calendars cannot be loaded, and changes nothing that is ticked', async () => {
    const { google, onChange } = await drawForm({ calendars: null })
    const list = vi.spyOn(google, 'listCalendars')
    expect(screen.getByText('Couldn’t load these calendars.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await settle()
    expect(list).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('connects another account for this Widget, and says why it could not', async () => {
    const { calls } = await drawForm({ connected: { error: 'too-many-tries', ok: false } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Connect another account' }))
    })
    expect(calls.connect).toEqual(['widget01'])
    expect(screen.getByRole('alert').textContent).toContain('Too many tries')
  })

  it('has five accounts at most', async () => {
    const connections = Array.from({ length: 5 }, (_, at) =>
      makeConnection({ account: `a${at}@example.com`, id: `a${at}`, needsReconnect: at === 4 }),
    )
    await drawForm({ state: { connections } })
    expect(screen.queryByRole('button', { name: 'Connect another account' })).toBeNull()
    expect(screen.getByText('You can connect up to 5 Google accounts.')).toBeTruthy()
    // One of them can still be made to work again.
    expect(screen.getByRole('button', { name: 'Reconnect a4@example.com' })).toBeTruthy()
  })

  it('disconnects an account, and leaves the focus on what is there', async () => {
    const { calls } = await drawForm({ state: { connections: [HOME, WORK] } })
    const button = screen.getByRole('button', { name: 'Disconnect person@work.example' })
    button.focus()
    await act(async () => {
      fireEvent.click(button)
    })
    expect(calls.disconnect).toEqual(['work'])
    expect(screen.queryByRole('group', { name: WORK.account })).toBeNull()
    expect(document.activeElement?.textContent).toBe('Connect another account')
  })

  it.each<[string, Partial<GoogleState>, string]>([
    ['signed out', { connections: null, email: null, plan: null }, 'Sign in to Lander'],
    ['lapsed', { isOnOffer: true, plan: 'paused' }, 'Needs Lander Plus. Upgrade'],
    ['free', { plan: 'off' }, 'Needs Lander Plus'],
  ])(
    'shows nothing of the accounts to someone %s, and asks for nothing',
    async (_name, state, label) => {
      const { google } = createFakeGoogle()
      const list = vi.spyOn(google, 'listCalendars')
      await drawForm({ state })
      expect(screen.queryByText('person@example.com')).toBeNull()
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
      expect(list).not.toHaveBeenCalled()
    },
  )

  it('says when there is still no plan', async () => {
    await drawForm({ state: { plan: 'off' } })
    fireEvent.click(screen.getByRole('button', { name: 'Needs Lander Plus' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe(w('setup.plan.none'))
  })

  it('changes nothing for a Layout that may not be changed', async () => {
    await drawForm({}, {}, true)
    for (const box of screen.getAllByRole<HTMLInputElement>('checkbox', { name: /Team|person/ }))
      expect(box.disabled).toBe(true)
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Disconnect person@example.com' })
        .disabled,
    ).toBe(true)
  })

  it('offers how many events to show', async () => {
    const { onChange } = await drawForm({})
    fireEvent.click(screen.getByRole('combobox', { name: 'Show at most' }))
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      '1',
      '3',
      '5',
      '10',
    ])
    fireEvent.click(screen.getByRole('option', { name: '10' }))
    expect(onChange.mock.lastCall![0]).toMatchObject({ atMost: '10' })
    for (const [name, option] of [
      ['Show event titles', 'showTitles'],
      ['Show a Join button', 'showJoin'],
    ] as const) {
      fireEvent.click(screen.getByRole('switch', { name }))
      expect(onChange.mock.lastCall![0]).toMatchObject({ [option]: false })
    }
  })
})
