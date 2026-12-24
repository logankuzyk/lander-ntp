import { act, fireEvent, render, screen, within } from '@testing-library/preact'

import { rule } from '@/test/styles'

import { Calendar } from './Calendar'
import { EVENTS, makeAllDayEvent, makeTimedEvent, STORY_NOW } from './CalendarStory'

const MINUTE = 60_000
type Props = Parameters<typeof Calendar>[0]

const draw = (props: Partial<Props> = {}) => {
  const all: Props = {
    atMost: 3,
    events: EVENTS.few,
    hour12: false,
    onReconnect: async () => ({ ok: true }),
    reconnect: [],
    showJoin: true,
    showTitles: true,
    ...props,
  }
  return render(<Calendar {...all} />)
}
/** Each day's name and what its lines say. */
const days = () =>
  screen.queryAllByRole('list').map((list) => [
    list.getAttribute('aria-label'),
    within(list)
      .getAllByRole('listitem')
      .map((line) => [...line.children].map(({ textContent }) => textContent).join(' ')),
  ])
const joins = () => screen.queryAllByText('Join').map((link) => link.getAttribute('aria-label'))
/** In steps, as what a timer changes is only drawn, and the next one set, after it. */
const pass = async (minutes: number) => {
  for (let left = minutes; left > 0; left -= 10)
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 10) * MINUTE)))
}

beforeEach(() => {
  vi.useFakeTimers({ now: STORY_NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('has a line for each event, and a heading over the later days alone', () => {
  draw({ atMost: 10, events: EVENTS.many })
  expect(days()).toEqual([
    [
      'Today',
      ['All day Conference', 'Now Stand-up Join', '09:05 Planning Join', '13:00 Lunch with Sam'],
    ],
    [
      'Tomorrow',
      [
        '09:00 Design review with a title that is far too long to fit on one line of the Widget',
        '15:00 Busy',
      ],
    ],
    ['Friday', ['All day Day off']],
    ['Saturday', ['18:30 Dinner']],
    ['Monday', ['All day Thanksgiving']],
    ['Wednesday, October 14', ['10:00 Planning']],
  ])
  expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
    'Tomorrow',
    'Friday',
    'Saturday',
    'Monday',
    'Wednesday, October 14',
  ])
})

it.each([1, 3, 5, 10])('shows at most %i, all-day events counted', (atMost) => {
  draw({ atMost, events: EVENTS.many })
  expect(screen.getAllByRole('listitem')).toHaveLength(atMost)
})

it('says so when there is nothing, and after the last has ended', async () => {
  draw({ events: [EVENTS.few[0]!] })
  expect(screen.queryByText('Nothing in the next 7 days')).toBeNull()
  await pass(90)
  expect(screen.getByText('Nothing in the next 7 days')).toBeTruthy()
})

it('has Join from ten minutes before an event until it ends', async () => {
  draw({ events: [EVENTS.few[0]!] })
  await pass(49)
  expect(joins()).toEqual([])
  await pass(1)
  expect(joins()).toEqual(['Join: Planning, 10:00'])
  await pass(10)
  expect(joins()).toEqual(['Join: Planning, Now'])
  await pass(29)
  expect(joins()).toHaveLength(1)
  await pass(1)
  expect(joins()).toEqual([])
})

it('has the next day come up at midnight', async () => {
  draw({ events: [EVENTS.few[2]!] })
  expect(days()[0]![0]).toBe('Tomorrow')
  await pass(15 * 60 - 1)
  expect(days()[0]![0]).toBe('Tomorrow')
  await pass(1)
  expect(days()[0]![0]).toBe('Today')
  expect(screen.queryByRole('heading')).toBeNull()
})

it('sets one timer, for the next thing that changes and not for each second', async () => {
  const view = draw({ events: EVENTS.few })
  await pass(1)
  expect(vi.getTimerCount()).toBe(1)
  const set = vi.spyOn(globalThis, 'setTimeout')
  await pass(48)
  expect(set).not.toHaveBeenCalled()
  view.unmount()
  await pass(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('catches up when a device that slept is looked at again', () => {
  draw({ events: EVENTS.few })
  // Its timers stood still.
  vi.setSystemTime(STORY_NOW + 4.5 * 60 * MINUTE)
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(days()[0]).toEqual(['Today', ['Now Lunch with Sam']])
})

it('opens the event and the call in tabs of their own, which are told nothing', () => {
  draw({ events: EVENTS.joinable })
  const links = screen.getAllByRole('link')
  expect(links).toHaveLength(5)
  for (const link of links) {
    expect(link).toMatchObject({ rel: 'noopener noreferrer', target: '_blank' })
    expect(link.getAttribute('href')).toMatch(/^https:/)
  }
  expect(screen.getByRole('link', { name: 'Planning' }).getAttribute('href')).toContain(
    'google.com/calendar',
  )
  expect(screen.getByRole('link', { name: 'Join: Planning, 09:05' }).getAttribute('href')).toBe(
    'https://meet.google.com/aaa-bbbb-ccc',
  )
})

it('has no Join when that is off, nor a link where an event has none', () => {
  draw({
    events: [
      makeTimedEvent('One', STORY_NOW, STORY_NOW + MINUTE, {
        joinLink: 'https://zoom.us/j/1',
        link: null,
      }),
    ],
    showJoin: false,
  })
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText('One')).toBeTruthy()
})

it('has the whole title, the end and the place on hover', () => {
  draw({ atMost: 10, events: [...EVENTS.few, makeAllDayEvent('Conference', 6, 9)] })
  const tip = (name: string) => screen.getByText(name).getAttribute('title')
  expect(tip('Lunch with Sam')).toBe('Lunch with Sam\nUntil 14:00\n100 Example Street')
  expect(tip('Planning')).toBe('Planning\nUntil 10:30')
  expect(tip('Conference')).toBe('Conference\nUntil Thursday, October 8')
})

it('says nowhere what an event is called, or where it is, with titles hidden', () => {
  const { container } = draw({ atMost: 10, events: EVENTS.many, showTitles: false })
  for (const { place, title } of EVENTS.many) {
    if (title) expect(container.innerHTML).not.toContain(title)
    if (place) expect(container.innerHTML).not.toContain(place)
  }
  expect(days()[0]).toEqual([
    'Today',
    ['All day Busy', 'Now Busy Join', '09:05 Busy Join', '13:00 Busy'],
  ])
  expect(joins()).toEqual(['Join: Busy, Now', 'Join: Busy, 09:05'])
  expect(screen.getAllByText('Busy')[3]!.getAttribute('title')).toBe('Until 14:00')
})

it('draws what strangers wrote as text', () => {
  const title = '<img src=x onerror=alert(1)>'
  const { container } = draw({ events: [makeTimedEvent(title, STORY_NOW, STORY_NOW + MINUTE)] })
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText(title)).toBeTruthy()
})

it('has am and pm by the setting of the page', () => {
  draw({ hour12: true })
  expect(screen.getByText(/^1:00\sPM$/)).toBeTruthy()
})

it('has a line for an account that has to be connected again, which says what went wrong', async () => {
  const onReconnect = vi.fn(async () => ({ error: 'network' as const, ok: false as const }))
  draw({ onReconnect, reconnect: ['name@example.com'] })
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect name@example.com' }))
  })
  expect(onReconnect).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t connect')
})

it('cuts a long title, and lines up on the side of its Slot', () => {
  expect(rule('.calendar__title')).toContain('text-overflow: ellipsis')
  expect(rule('.calendar__title')).toContain('overflow: hidden')
  expect(rule('.calendar')).toContain('justify-items: var(--widget-align)')
  expect(rule('.calendar')).toContain('var(--widget-size)')
})
