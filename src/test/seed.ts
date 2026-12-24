import { browser } from 'wxt/browser'

import type { Background } from '@/backdrop/storage'
import { backgroundItem } from '@/backdrop/storage'
import { checkLayout, type Slot } from '@/layout/slots'
import { layoutItem } from '@/layout/storage'
import { NEWS } from '@/onboarding/callouts'
import { seenOnInstall } from '@/onboarding/install'
import { signInInviteItem } from '@/onboarding/signInInvite'
import type { Onboarding } from '@/onboarding/storage'
import { onboardingItem, pendingItem } from '@/onboarding/storage'
import { MANIFEST_CACHE_SHAPE, manifestCache, photoState } from '@/photos/storage'
import type { Place, Settings } from '@/settings/schema'
import { DEFAULT_SETTINGS } from '@/settings/schema'
import { settingsItem } from '@/settings/storage'
import { cacheKey, type Weather } from '@/weather/openMeteo'
import { weatherSource } from '@/weather/weatherSource'
import { effectiveUnit, unitFromSettings, type WeatherUnit } from '@/widgets/Weather/units'

import { fakeAccountServer } from './accountServer'
import { makeManifest, makePlace, makeWeather, STORY_PHOTOS } from './fixtures'

export type PageSeed = {
  /** The email this browser is signed in with; see `stubAccount` for what answers it. */
  account?: string
  background?: Background
  /** Uploaded icons by id, which a Quick dial shows without asking its site for one. */
  icons?: Record<string, string>
  /** A change made on this device, waiting for the sign-in offer. */
  invitePending?: boolean
  /** What `sync:layout` holds. Without it the page works the Layout out from `settings`. */
  layout?: unknown
  /** The photo manifest's say over the weather: `{ enabled: false }` switches it off. */
  manifestWeather?: { enabled: boolean }
  /** Readings, in degrees Celsius, for other places a stored Layout's Weathers are at. */
  moreWeather?: readonly { place: Place; weather: Weather }[]
  /** The record synced between devices: what a returning install has. */
  onboarding?: Onboarding
  /** A new install's record, kept on this device until the welcome is answered. */
  pending?: Onboarding
  /** A raw sync value, including a version this code cannot write. */
  rawLayout?: unknown
  settings?: Settings
  /** A reading for the place in `settings.weather`, so the Weather shows without asking the forecast. */
  weather?: Weather
}

/** Story photos are served from the page's own origin, but the manifest only allows http(s). */
const absolute = (url: string) => new URL(url, globalThis.location.href).href

/**
 * Stores a reading for a place, fresh. For a story whose `play` adds a Weather for a place no
 * Weather on the page was at: the page forgets readings no Weather uses once it has loaded
 * (`usePruneReadings`), so one seeded with the page is gone by then.
 */
export async function seedReading(
  place: Place,
  unit: Settings['weather']['unit'],
  weather: Weather,
) {
  await weatherSource.cache.set(cacheKey(place, unit), { data: weather, fetchedAt: Date.now() })
}

/**
 * Fills the (fake) browser storage so `App` draws a given state of the page with nothing to
 * fetch: the photos come from a fresh manifest cache, so `getManifest` serves them and does not
 * revalidate. Stories call it from `beforeEach`; tests call it before rendering.
 */
export async function seedPage({
  account,
  background,
  icons = {},
  invitePending,
  layout,
  manifestWeather,
  moreWeather = [],
  onboarding,
  pending,
  rawLayout,
  settings = DEFAULT_SETTINGS,
  weather,
}: PageSeed = {}) {
  await manifestCache.setValue({
    data: {
      ...makeManifest(
        STORY_PHOTOS.map((photo) => ({
          ...photo,
          pageUrl: absolute(photo.pageUrl),
          sizes: photo.sizes.map((size) => ({ ...size, url: absolute(size.url) })),
        })),
      ),
      ...(manifestWeather && { weather: manifestWeather }),
    },
    etag: null,
    fetchedAt: Date.now(),
    shape: MANIFEST_CACHE_SHAPE,
  })
  // The rotation draws from this bag, so the first photo is always the same one, not a random one.
  await photoState.setValue({
    bag: STORY_PHOTOS.map((photo) => photo.id),
    currentId: null,
    shownAt: Date.now(),
  })
  await settingsItem.setValue(settings)
  if (background) await backgroundItem.setValue(background)
  await browser.storage.sync.set(
    Object.fromEntries(Object.entries(icons).map(([id, data]) => [`icon:${id}`, { data, v: 1 }])),
  )
  if (layout) await layoutItem.setValue(checkLayout(layout))
  if (rawLayout) await browser.storage.sync.set({ layout: rawLayout })
  if (weather) {
    const { place } = settings.weather
    const unit = effectiveUnit(unitFromSettings(settings.weather), place)
    if (!place) throw new Error('seedPage: a weather reading needs settings.weather.place')
    await weatherSource.cache.set(cacheKey(place, unit), { data: weather, fetchedAt: Date.now() })
  }
  for (const more of moreWeather) {
    await weatherSource.cache.set(cacheKey(more.place, 'celsius'), {
      data: more.weather,
      fetchedAt: Date.now(),
    })
  }
  if (onboarding) await onboardingItem.setRemoteValue(onboarding)
  if (pending) await pendingItem.setValue(pending)
  if (invitePending) await signInInviteItem.setValue(true)
  if (account) await browser.storage.local.set({ account: { email: account, token: 'story' } })
}

/** What someone who has seen all the news has dismissed. */
const SEEN_NEWS = NEWS.map(({ id }) => id)
/** What a new install has dismissed, as `recordInstall` writes it. */
const SEEN_ON_INSTALL = seenOnInstall()

/** Weather on for Victoria in degrees Celsius, as an update from 0.2.x leaves the settings. */
const WEATHER_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  weather: { ...DEFAULT_SETTINGS.weather, enabled: true, place: makePlace(), unit: 'celsius' },
}

/** A Weather as the Layout stores it: the Victoria reading seeded above is the one it shows. */
const weatherIn = (
  slot: Slot,
  id: string,
  place: Place = makePlace(),
  unit: WeatherUnit = 'celsius',
) => ({
  id,
  options: { place, unit },
  slot,
  type: 'weather',
})

/** A Clock as the Layout stores it. */
const clockIn = (slot: Slot, id: string, showSeconds = false) => ({
  id,
  options: { showDate: true, showSeconds },
  slot,
  type: 'clock',
})

/** Eight Widgets: a Clock in each middle Slot and one above, and a Weather in each corner. */
const EIGHT_WIDGETS = {
  v: 2,
  widgets: [
    clockIn('middle-centre', 'clock0aa'),
    clockIn('middle-left', 'clock0bb'),
    clockIn('middle-right', 'clock0cc'),
    clockIn('top-centre', 'clock0dd', true),
    weatherIn('top-left', 'weather1'),
    weatherIn('top-right', 'weather2'),
    weatherIn('bottom-left', 'weather3'),
    weatherIn('bottom-right', 'weather4'),
  ],
}

/**
 * Nine Widgets, one more than the Widget limit: the eight above and a Weather below the middle.
 * A Layout can come to hold more than the limit (two devices that each added one before syncing,
 * or a lower limit), and it loads whole: nothing is removed or hidden.
 */
const NINE_WIDGETS = {
  v: 2,
  widgets: [...EIGHT_WIDGETS.widgets, weatherIn('bottom-centre', 'weather5')],
}

const monthIn = (slot: string, size?: 'L') => ({
  id: `month-${slot}`,
  options: { format: 'long', look: 'month', showYear: true },
  ...(size && { size }),
  slot,
  type: 'date',
})

/** A month at the top and at the bottom of each column. */
const twoMonthsEach = (size?: 'L') => ({
  v: 2,
  widgets: (['left', 'centre', 'right'] as const).flatMap((column) => [
    monthIn(`top-${column}`, size),
    monthIn(`bottom-${column}`, size),
  ]),
})

/**
 * Every column taken from top to bottom, with fewer Widgets than the limit: no Slot has room, on a
 * window 768 tall or less.
 */
const NO_ROOM = twoMonthsEach('L')

/** What is left in each column of a window 768 tall is enough for a Clock and not for Bookmarks. */
const SOME_ROOM = twoMonthsEach()

/**
 * An update from v0.2.3 with the Weather off but set up for Victoria: its place is kept as
 * waiting, and the first Weather added starts there with Automatic units.
 */
const WEATHER_OFF_BUT_SET_UP: Settings = {
  ...DEFAULT_SETTINGS,
  weather: { ...DEFAULT_SETTINGS.weather, enabled: false, place: makePlace(), unit: 'celsius' },
}

const VANCOUVER = makePlace({ latitude: 49.28, longitude: -123.12, name: 'Vancouver' })

const DATE_OPTIONS = {
  format: 'short',
  look: 'line',
  showYear: false,
  weekNumbers: false,
  weekStartsOn: 'monday',
}

/** A small square of a colour, as an uploaded icon is stored: a 1 by 1 PNG, which scales. */
export const ICONS = {
  iconblue:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mOIrvkFAAMHAdIah5zLAAAAAElFTkSuQmCC',
  icongold:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4sM8NAASWAfVg+TEXAAAAAElFTkSuQmCC',
  iconpink:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mN4nTcNAAQ3AfCbnvG5AAAAAElFTkSuQmCC',
}

const SITES = [
  'Mail',
  'Calendar',
  'Maps',
  'News',
  'Music',
  'Photos',
  'Docs',
  'Code',
  'Films',
  'Shop',
]

/** So many Quick dials in one Slot, each with an uploaded icon. */
const dialsIn = (slot: string, count: number) =>
  SITES.slice(0, count).map((label, index) => ({
    id: `dial-${slot}-${index}`,
    options: {
      colour: '#ffffff',
      icon: Object.keys(ICONS)[index % 3],
      label,
      newTab: false,
      showIcon: true,
      url: `https://${label.toLowerCase()}.example.com/`,
    },
    slot,
    type: 'quick-dial',
  }))

const EVERY_WIDGETS = {
  v: 2,
  widgets: [
    clockIn('middle-centre', 'clock1aa'),
    { id: 'date0001', options: DATE_OPTIONS, slot: 'top-centre', type: 'date' },
    {
      id: 'analog01',
      options: { face: 'ticks', showDate: true, showSeconds: true },
      slot: 'bottom-right',
      type: 'analog-clock',
    },
    {
      id: 'bookmarks1',
      options: { folder: 'bar', openInNewTab: false, showFolderName: true },
      slot: 'top-left',
      type: 'bookmarks',
    },
    weatherIn('top-right', 'weather1'),
    ...dialsIn('bottom-centre', 1),
  ],
}

const EVERY_WIDGETS_AT_LIMIT = {
  v: 2,
  widgets: [
    ...EVERY_WIDGETS.widgets,
    weatherIn('bottom-left', 'weather2', VANCOUVER),
    {
      id: 'analog02',
      options: { face: 'numerals', showDate: false, showSeconds: false },
      slot: 'middle-right',
      type: 'analog-clock',
    },
  ],
}

/** Two Weathers for different places, in one Slot: they differ only by name. */
const TWO_WEATHERS = {
  v: 2,
  widgets: [weatherIn('top-right', 'weather1'), weatherIn('top-right', 'weather2', VANCOUVER)],
}

/**
 * A Clock in the middle and a Weather in the top left Slot, with room on its right: the options
 * popover opens to the right of it.
 */
const OPTIONS_WEATHER_BESIDE = {
  v: 2,
  widgets: [clockIn('middle-centre', 'clock0aa'), weatherIn('top-left', 'weather1')],
}

/**
 * The states of the whole page that the `App` stories show. Defined once, so a story and
 * the test that checks it cannot drift apart.
 */
export const PAGE_SEEDS = {
  /** An update by someone signed out who has seen the note before: the one about accounts. */
  accountsNews: { onboarding: { dismissed: ['layout'], welcomed: true } },
  /** Eight Widgets, the Widget limit, with room left: the Add menu says why it adds nothing. */
  addMenuAtLimit: {
    layout: EIGHT_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** No Slot has room: the Add menu's items are unavailable, each with its reason. */
  addMenuNoRoom: {
    layout: NO_ROOM,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
  },
  /** A new install, past the welcome: the Add menu has the Clock and the Weather to offer. */
  addMenuOpen: { onboarding: { dismissed: SEEN_NEWS, welcomed: true } },
  /** Some room in each column: Bookmarks do not fit, and smaller Widgets do. */
  addMenuSomeFit: {
    layout: SOME_ROOM,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
  },
  /** Weather off but set up for Victoria; the first Weather added starts from that. */
  addMenuWaitingOptions: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_OFF_BUT_SET_UP,
    weather: makeWeather({ temperature: 13.4 }),
  },
  colourDark: {
    background: { colour: '#1d3557', favouritesOnly: false, kind: 'colour', v: 1 },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  colourLight: {
    background: { colour: '#f2e8cf', favouritesOnly: false, kind: 'colour', v: 1 },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  colourMid: {
    background: { colour: '#a8dadc', favouritesOnly: false, kind: 'colour', v: 1 },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  colourWithSettingsOpen: {
    background: { colour: '#f2e8cf', favouritesOnly: false, kind: 'colour', v: 1 },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Eight Widgets, including every type, for seeing the whole page at the Widget limit. */
  everyWidgetAtTheLimit: {
    icons: ICONS,
    layout: EVERY_WIDGETS_AT_LIMIT,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Every Widget over a light preset, in Edit mode when its story enters it. */
  everyWidgetEditingOnLightColour: {
    background: { colour: '#f2e8cf', favouritesOnly: false, kind: 'colour', v: 1 },
    icons: ICONS,
    layout: EVERY_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Every Widget over the darkest preset. */
  everyWidgetOnDarkColour: {
    background: { colour: '#1d3557', favouritesOnly: false, kind: 'colour', v: 1 },
    icons: ICONS,
    layout: EVERY_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Every Widget over a light preset. */
  everyWidgetOnLightColour: {
    background: { colour: '#f2e8cf', favouritesOnly: false, kind: 'colour', v: 1 },
    icons: ICONS,
    layout: EVERY_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Every Widget over the story photo. */
  everyWidgetOnPhoto: {
    icons: ICONS,
    layout: EVERY_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** The same update with both off: an empty page, as before, and the note says Add brings them back. */
  layoutNewsBothOff: {
    onboarding: { dismissed: [], welcomed: true },
    settings: { ...DEFAULT_SETTINGS, clock: { ...DEFAULT_SETTINGS.clock, enabled: false } },
  },
  /**
   * The first tab after updating from v0.2.3 with the Clock and the Weather both on: welcomed
   * long ago, nothing dismissed, so the note about the Layout is up at the Edit button.
   */
  layoutNewsClockAndWeather: {
    onboarding: { dismissed: [], welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** The same update with the Clock on and the Weather off (the settings as they come). */
  layoutNewsClockOnly: { onboarding: { dismissed: [], welcomed: true } },
  /** The same update with the Clock off and the Weather on but with no place: its setup button. */
  layoutNewsWeatherOnly: {
    onboarding: { dismissed: [], welcomed: true },
    settings: {
      ...DEFAULT_SETTINGS,
      clock: { ...DEFAULT_SETTINGS.clock, enabled: false },
      weather: { ...DEFAULT_SETTINGS.weather, enabled: true },
    },
  },
  /** A Layout saved by a newer version, with one known and one unknown Widget. */
  newerLayout: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    rawLayout: {
      v: 3,
      widgets: [
        clockIn('middle-centre', 'clocknew1'),
        { id: 'future01', options: { colour: 'teal' }, slot: 'top-left', type: 'timetable' },
      ],
    },
  },
  /** The first tab after installing: the welcome, over the photo. */
  newInstall: { pending: { dismissed: SEEN_ON_INSTALL, welcomed: false } },
  /**
   * A Clock in the middle and a Weather with room on its right, both stored: the options
   * popover opens to the right of either.
   */
  optionsWeatherBeside: {
    layout: OPTIONS_WEATHER_BESIDE,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Someone who has seen all the news but that of Lander Plus. */
  plusNews: { onboarding: { dismissed: ['layout', 'accounts', 'sign-in-invite'], welcomed: true } },
  /** Someone using it day to day, with the settings as they come. */
  settledInstall: { onboarding: { dismissed: SEEN_NEWS, welcomed: true } },
  /** A new install that skipped the welcome and then made its first change. */
  signInInvite: {
    invitePending: true,
    onboarding: { dismissed: SEEN_ON_INSTALL, welcomed: true },
    settings: { ...DEFAULT_SETTINGS, font: 'geist' },
  },
  /** A Clock with seconds, which is wider. */
  slotsClockWithSeconds: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: {
      ...DEFAULT_SETTINGS,
      clock: { ...DEFAULT_SETTINGS.clock, showSeconds: true },
    },
  },

  /** A tall Widget at the side and a wide one in the middle: they share no column and no row. */
  slotsCrossing: {
    layout: {
      v: 2,
      widgets: [
        { id: 'books001', options: {}, slot: 'top-left', type: 'bookmarks' },
        clockIn('middle-centre', 'clock0aa', true),
        weatherIn('bottom-right', 'weather1'),
      ],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** A stored Layout of eight Widgets: four Clocks and four Weathers, all for one place. */
  slotsEightWidgets: {
    layout: EIGHT_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Both off: an empty page over the photo. */
  slotsEmpty: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: { ...DEFAULT_SETTINGS, clock: { ...DEFAULT_SETTINGS.clock, enabled: false } },
  },
  /** A Layout in cells, as a test build of phase 3 stored it: read as Slots, by where each was. */
  slotsFromCells: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    rawLayout: {
      v: 1,
      widgets: [
        { col: 5, h: 2, id: 'clock0aa', options: {}, row: 4, type: 'clock', w: 4 },
        {
          col: 11,
          h: 2,
          id: 'weather1',
          options: { place: makePlace(), unit: 'celsius' },
          row: 1,
          type: 'weather',
          w: 2,
        },
        { col: 1, h: 2, id: 'date0001', options: {}, row: 7, type: 'date', w: 4 },
        { col: 1, h: 2, id: 'analog01', options: {}, row: 5, type: 'analog-clock', w: 2 },
      ],
    },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** One column with a Widget in each of its Slots, and nothing beside it. */
  slotsFullColumn: {
    layout: {
      v: 2,
      widgets: [
        weatherIn('top-centre', 'weather1'),
        clockIn('middle-centre', 'clock0aa'),
        clockIn('middle-centre', 'clock0bb', true),
        { id: 'analog01', options: {}, slot: 'bottom-centre', type: 'analog-clock' },
      ],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** The left column taken from top to bottom, and a Weather on the right to drag to it. */
  slotsFullLeftColumn: {
    layout: {
      v: 2,
      widgets: [
        ...NO_ROOM.widgets.filter(({ slot }) => slot.endsWith('left')),
        { id: 'analog02', options: {}, slot: 'top-left', type: 'analog-clock' },
        weatherIn('top-right', 'weather1'),
      ],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** A new install, past the welcome: the Layout worked out from the defaults, the Clock alone. */
  slotsNewInstall: { onboarding: { dismissed: SEEN_NEWS, welcomed: true } },
  /** A stored Layout of nine, over the Widget limit: all nine are drawn. */
  slotsNineWidgets: {
    layout: NINE_WIDGETS,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** A row of three Quick dials under the Clock. */
  slotsQuickDialRow: {
    icons: ICONS,
    layout: {
      v: 2,
      widgets: [clockIn('middle-centre', 'clock0aa'), ...dialsIn('bottom-centre', 3)],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
  },
  /** Ten, over the Widget limit, which wrap where there is no room for a row of them. */
  slotsQuickDialRowWraps: {
    icons: ICONS,
    layout: { v: 2, widgets: dialsIn('bottom-centre', 10) },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
  },
  /** Three down each side of the page. */
  slotsQuickDialSides: {
    icons: ICONS,
    layout: { v: 2, widgets: [...dialsIn('middle-left', 3), ...dialsIn('bottom-right', 3)] },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
  },
  /** Two Weathers, one for Victoria and one for Vancouver, each with its reading. */
  slotsTwoWeathers: {
    layout: TWO_WEATHERS,
    moreWeather: [{ place: VANCOUVER, weather: makeWeather({ temperature: 9.1 }) }],
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /**
   * Someone who updated with the Clock and the Weather on: the Layout is worked out from their
   * settings, and nothing is stored in `sync:layout`.
   */
  slotsUpdatedClockAndWeather: {
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /**
   * The first tab after installing, with the Clock and a Weather for Victoria both on (the
   * settings an install might have by now): the welcome, then a tour of two widgets and no
   * setup button. A new install on its defaults has the Clock alone (`newInstall`).
   */
  tourClockAndWeather: {
    pending: { dismissed: SEEN_ON_INSTALL, welcomed: false },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** The first tab after installing, with both off: the welcome over an empty page. */
  tourEmptyPage: {
    pending: { dismissed: SEEN_ON_INSTALL, welcomed: false },
    settings: { ...DEFAULT_SETTINGS, clock: { ...DEFAULT_SETTINGS.clock, enabled: false } },
  },
  /**
   * The first tab after installing, with the Clock off and a Weather on that has no place: its
   * setup button is on the page, so the tour has a stop for it.
   */
  tourWeatherWaiting: {
    pending: { dismissed: SEEN_ON_INSTALL, welcomed: false },
    settings: {
      ...DEFAULT_SETTINGS,
      clock: { ...DEFAULT_SETTINGS.clock, enabled: false },
      weather: { ...DEFAULT_SETTINGS.weather, enabled: true },
    },
  },
  /** Just signed in, to an account that holds another page than this one: which to keep is asked. */
  twoPages: {
    account: 'person@example.com',
    layout: OPTIONS_WEATHER_BESIDE,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** The same, with an email as long as they come. */
  twoPagesLongEmail: {
    account:
      'a.very.long.address.that.someone.really.does.use+lander@mail.department.example-organisation.com',
    layout: OPTIONS_WEATHER_BESIDE,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
    weather: makeWeather({ temperature: 13.4 }),
  },
  /** Weather switched on with a place, showing a reading. */
  weatherOn: {
    layout: {
      v: 2,
      widgets: [weatherIn('top-right', 'weather0', makePlace({ countryCode: 'CA' }), 'automatic')],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: {
      ...DEFAULT_SETTINGS,
      weather: {
        ...DEFAULT_SETTINGS.weather,
        enabled: true,
        place: makePlace(),
        unit: 'celsius',
      },
    },
    weather: makeWeather({ temperature: 13.4 }),
  },
} satisfies Record<string, PageSeed>

/** What a Weather's box says when it has no reading to show. */
export type WeatherBoxState = 'failed' | 'loading' | 'off'

/** The sizes the Weather stories draw it at. */
export type WeatherBoxSize = 'largest' | 'smallest' | 'starting'

const SIZES = { largest: 'L', smallest: 'S', starting: undefined } as const

/**
 * A page with one Weather, at one of its sizes, that has no reading to show: `loading` has none
 * cached and its request never answers (see `stubRequests`), `failed` has none and its request
 * fails, and `off` has the photo manifest switch the weather off. The Weather stories and the
 * test that checks them both draw from this.
 */
export function weatherStateSeed(state: WeatherBoxState, size: WeatherBoxSize): PageSeed {
  return {
    layout: {
      v: 2,
      widgets: [{ ...weatherIn('top-right', 'weather1'), size: SIZES[size] }],
    },
    manifestWeather: state === 'off' ? { enabled: false } : undefined,
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
  }
}

/** What a Weather's setup button asks for: a place, Firefox's agreement, or the device's location. */
export type WeatherSetupKind = 'consent' | 'location' | 'place'

/**
 * A page with one Weather at one of its sizes that is waiting for something, so the box draws
 * its setup button. Nothing is cached or fetched. The Weather setup stories and the test that
 * checks them draw from this. What the button says depends on the options and on the browser,
 * which the story sets up as well (see `.storybook/browserStubs`):
 *
 * - `place` (the default): the options are empty, as a Weather's are when added, so "Choose a
 *   place".
 * - `consent`: a place is picked, but on Firefox without the agreement to send it, so "Allow
 *   sending your place".
 * - `location`: it follows the device, which the browser has not allowed this page to read, so
 *   "Allow location".
 */
export function weatherSetupSeed(size: WeatherBoxSize, kind: WeatherSetupKind = 'place'): PageSeed {
  const options = {
    consent: { place: makePlace(), unit: 'celsius' },
    location: { followDevice: true, unit: 'celsius' },
    place: {},
  }[kind]
  return {
    layout: {
      v: 2,
      widgets: [{ id: 'weather1', options, size: SIZES[size], slot: 'top-right', type: 'weather' }],
    },
    onboarding: { dismissed: SEEN_NEWS, welcomed: true },
    settings: WEATHER_SETTINGS,
  }
}

/**
 * Stands in for the network in a story, so it asks nobody: `hang` never answers, so a
 * Weather is left loading; `fail` fails as if offline. Returns what puts the real one back.
 */
export function stubRequests(kind: 'fail' | 'hang'): () => void {
  const real = globalThis.fetch
  globalThis.fetch = () =>
    kind === 'hang'
      ? new Promise<Response>(() => {})
      : Promise.reject(new TypeError('Failed to fetch'))
  return () => {
    globalThis.fetch = real
  }
}

/**
 * Stands in for the account server in a story, with an account that holds `layout`. It answers in
 * memory, so nothing is sent. Returns what puts the real `fetch` back.
 */
export function stubAccount({ email, layout }: { email: string; layout: unknown }): () => void {
  const server = fakeAccountServer({ email })
  server.put('layout', layout)
  const real = globalThis.fetch
  globalThis.fetch = server.fetch
  return () => {
    globalThis.fetch = real
  }
}
