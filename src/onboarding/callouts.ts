import { billingWords } from '@/billing/copy'
import type { SectionId } from '@/components/SettingsPanel/SettingsPanel'
import type { Settings } from '@/settings/schema'

import { COPY } from './copy'
import type { CalloutTarget } from './target'

type CalloutBase = {
  /** Whether the feature can be used at all right now. Checked once, before the note is shown. */
  available?: () => Promise<boolean>
  body: string
  /** Stored once dismissed, so never reuse one. */
  id: string
  /**
   * Only for someone signed in who has no plan, while Lander Plus is on offer to them. For anyone
   * else it is as if it were not there: it holds nothing back, and is not recorded as seen.
   */
  offered?: true
  /** False once there is nothing left to point out, such as a widget already switched on. */
  relevant?: (settings: Settings) => boolean
  /** Only for someone who is signed out. Anyone signed in is passed over, to the next one. */
  signedOut?: true
  title: string
}

/**
 * A short note about one part of the settings, drawn by components/Callout: a stop on the
 * settings panel's own tour, or news of something to set up there. It sits where the
 * `callout--<section>` rule in style.css puts it.
 */
export type SettingsStop = CalloutBase & {
  /** The settings section it is about. */
  section: SectionId
  target?: undefined
}

/**
 * A short note about something on the page itself, such as the Edit button or a Widget: placed
 * beside it by script, with a pointer at it, so it follows the thing if it moves (see
 * `CalloutTarget` and components/Callout). It needs no rule in style.css. Not drawn while its
 * target is not on the page; a news item that cannot be drawn is not used up, and holds the
 * ones behind it back (like one that is `available`), so that they keep their order.
 */
export type PageCallout = CalloutBase & {
  /** Label for starting a walk attached to this note, or for what it opens. */
  actionLabel?: string
  /** What its action opens, as it dismisses the note. */
  opens?: 'sign-in' | 'upgrade'
  section?: undefined
  /** For a one-step note, "Show me" goes into edit mode as it dismisses the note. */
  showMe?: 'edit'
  target: CalloutTarget
  /** The stops shown after its action is pressed. */
  walk?: readonly TourStop[]
}

export type CalloutInfo = PageCallout | SettingsStop

/** What the page is doing while a stop of the tour is up. */
export type PageState = {
  /** The Add menu is open. */
  adding: boolean
  /** The page is in edit mode. */
  editing: boolean
  /** Photo details are open without taking focus from the callout. */
  info?: boolean
}

/**
 * A stop of the tour on the page itself: placed beside its target like a piece of news. Next
 * brings the page to the next stop's `show`, so each stop is seen as it is described; nothing on
 * the Layout changes.
 */
export type PageTourStop = CalloutBase & {
  /**
   * Comes only when a Widget was added at the stop before it, whose number it shares. The page is
   * the person's while it is up: they may set the Widget up, and Done goes on.
   */
  afterAdding?: true
  /**
   * Tells the person to change something on the page, so it is left out when the Layout cannot be
   * changed (a newer version of the page wrote it): the tour does not instruct what the page will
   * not do.
   */
  changes?: true
  /** Said at the end of the body in Chrome alone, whose own bar it is about. */
  inChrome?: string
  /** The body for a Layout that cannot be changed, where the usual one says to change it. */
  readOnlyBody?: string
  section?: undefined
  /** What the page is doing while the stop is up. */
  show: PageState
  /**
   * What it points at: a target, `'widget'` for the first Widget on the page, whichever type that
   * is, or `'menu-item'` for the first item in the Add menu, which the stop opens (the note then
   * sits beside the menu: the menu opens upward from the Add button, and a note beside the button
   * would cover it).
   */
  target: 'menu-item' | 'widget' | CalloutTarget
  /** Said at the end of the body; the tour has no stop of its own for the setup button. */
  unlessSetup?: string
  /**
   * Only in the tour of a page that has this: a Widget (`widget`), or one waiting for the person
   * to set it up (`setup`). Otherwise the stop has nothing to point at and is left out.
   */
  when?: 'setup' | 'widget'
}

export type TourStop = PageTourStop | SettingsStop

const EDIT_STOP: PageTourStop = {
  body: COPY['tour-edit.body'],
  id: 'tour-edit',
  inChrome: COPY['tour-edit.chrome-bar'],
  readOnlyBody: COPY['tour-edit.read-only-body'],
  show: { adding: false, editing: false },
  target: 'edit',
  title: COPY['tour-edit.title'],
}

/**
 * The tour a new install is offered after the welcome, in order: edit mode and the Add menu on
 * the page, with a stop at Done for someone who adds a Widget, then the settings panel's
 * Background (its own stop, drawn inside it). Someone signed out is offered signing in after that
 * (`PageSignInInvite`). `planTour` picks the stops a page has. The update note has a walk of its own, which starts
 * at the same Edit stop. The words are the owner's.
 */
export const TOUR: readonly TourStop[] = [
  EDIT_STOP,
  {
    body: COPY['tour-add.body'],
    changes: true,
    id: 'tour-add',
    show: { adding: true, editing: true },
    target: 'menu-item',
    title: COPY['tour-add.title'],
    unlessSetup: COPY['tour-add.setup'],
  },
  {
    afterAdding: true,
    body: COPY['tour-done.body'],
    changes: true,
    id: 'tour-done',
    show: { adding: false, editing: true },
    target: 'edit',
    title: COPY['tour-done.title'],
  },
  {
    body: COPY['tour-photos.body'],
    id: 'tour-photos',
    section: 'photos',
    title: COPY['tour-photos.title'],
  },
]

/** The update note's walk: edit mode, a photo's details, and what is new since 0.2.3. */
const NEWS_WALK: readonly TourStop[] = [
  // Someone who has had the page for a while has met Chrome's bar already.
  { ...EDIT_STOP, inChrome: undefined },
  {
    body: COPY['news-photo-details.body'],
    id: 'news-photo-details',
    show: { adding: false, editing: false, info: true },
    target: 'photo-details',
    title: COPY['news-photo-details.title'],
  },
  {
    body: COPY['news-widgets-add.body'],
    changes: true,
    id: 'news-widgets-add',
    show: { adding: true, editing: true },
    target: 'menu-item',
    title: COPY['news-widgets-add.title'],
  },
  {
    body: COPY['news-photo-heart.body'],
    id: 'news-photo-heart',
    show: { adding: false, editing: false, info: true },
    target: 'photo-heart',
    title: COPY['news-photo-heart.title'],
  },
  {
    body: COPY['news-background.body'],
    id: 'news-background',
    section: 'photos',
    title: COPY['news-background.title'],
  },
]

/**
 * Shown once, one a page load and in this order, to people who had the extension before the
 * feature arrived. A new install never sees these (`recordInstall` records them as seen), as the
 * tour covers the same ground, apart from one that is `offered`, which it does not cover. To announce a feature, add an entry here (and a stop in TOUR if it
 * earns one).
 *
 * `layout` is the one note for 0.3.0, the update that put the page on a Layout. It sits at the Edit
 * button, which is always on the page once the Bottom bar has drawn, so it is not held back by a
 * missing target. Its words have to be true of every page that update leaves, down to one with
 * the Clock and the Weather both off, which is an empty page as before. The Weather's old news,
 * "New: weather", opened a settings tab that is gone now the Weather's options are on the widget,
 * so it was removed; its id stays in the `dismissed` list of anyone who saw it, and harms nothing
 * there. Do not reuse `weather` as an id.
 *
 * `accounts` sits at the Settings button, as Account is inside it, and has no stop in the tour.
 *
 * `lander-plus` sits there too, and waits for the day Lander Plus is on offer (`offered`).
 * `accounts` sits at the Settings button, as Account is inside it, and has no stop in `TOUR`: the tour ends with the invite.
 */
export const NEWS: readonly CalloutInfo[] = [
  {
    actionLabel: COPY['news.show-me'],
    body: COPY['news-layout.body'],
    id: 'layout',
    target: 'edit',
    title: COPY['news-layout.title'],
    walk: NEWS_WALK,
  },
  {
    actionLabel: COPY['sign-in'],
    body: COPY['news-accounts.body'],
    id: 'accounts',
    opens: 'sign-in',
    signedOut: true,
    target: 'settings',
    title: COPY['news-accounts.title'],
  },
  {
    actionLabel: billingWords('news.action'),
    body: billingWords('news.body'),
    id: 'lander-plus',
    offered: true,
    opens: 'upgrade',
    target: 'settings',
    title: billingWords('news.title'),
  },
]

/** IDs for the New marks shown in the current release. Keep these stable once stored. */
export const MARKS = [
  'photos',
  'photo-heart',
  'date',
  'analog-clock',
  'bookmarks',
  'quick-dial',
  'calendar',
] as const
