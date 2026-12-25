import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'preact/hooks'

import type { AccountState } from '@/account/account'
import { AccountSection } from '@/account/AccountSection'
import { presentFavourites } from '@/backdrop/favourites'
import { PHOTO_CHOICES, type PhotoChoice, photoChoice } from '@/backdrop/photoChoice'
import { type Background, DEFAULT_BACKGROUND, displayKind } from '@/backdrop/storage'
import { useFavourites } from '@/backdrop/useFavourites'
import { billingWords as w } from '@/billing/copy'
import type { BookmarksPort } from '@/bookmarks/types'
import { Callout } from '@/components/Callout/Callout'
import { ColourPicker } from '@/components/ColourPicker/ColourPicker'
import { MultiSelect } from '@/components/Dropdown/MultiSelect'
import { READ_ONLY_UPDATE_NOTE } from '@/components/EditMode/copy'
import { CloseIcon } from '@/components/Popover/CloseIcon'
import { usePopover } from '@/components/Popover/usePopover'
import { Welcome } from '@/components/Welcome/Welcome'
import type { SettingsStop } from '@/onboarding/callouts'
import { COPY } from '@/onboarding/copy'
import { NewMark } from '@/onboarding/NewMark'
import { useSeen } from '@/onboarding/useSeen'
import { useStrayPress } from '@/onboarding/useStrayPress'
import { useOwnPhotos } from '@/photos/own'
import { poolFor } from '@/photos/pool'
import { FREQUENCIES, type Frequency, type PhotoSettings } from '@/photos/rotation'
import type { Photo } from '@/photos/schema'
import { availableTags } from '@/photos/tags'
import { FONT_IDS, type FontId, FONTS } from '@/settings/fonts'
import type { Settings } from '@/settings/schema'
import type { StorageItemOptions } from '@/settings/useStorageItem'
import type { SyncStatus } from '@/sync/client'
import { Choice } from '@/widgetSystem/controls/Choice'
import { Switch } from '@/widgetSystem/controls/Switch'

import { Gallery } from './Gallery'
import { OwnPhotosSection } from './OwnPhotosSection'
import { PermissionsSection, type PermissionState } from './PermissionsSection'
import { WidgetsSection, type WidgetsSectionProps } from './WidgetsSection'

const FREQUENCY_LABELS: Record<Frequency, string> = {
  '1h': 'Every hour',
  '1m': 'Every minute',
  '5m': 'Every 5 minutes',
  '6h': 'Every 6 hours',
  '12h': 'Every 12 hours',
  '15m': 'Every 15 minutes',
  '30s': 'Every 30 seconds',
  daily: 'Every day',
  'every-visit': 'Every new tab',
}

/** What the panel says while the settings are from a newer version. */
const UPDATE_TO_CHANGE = READ_ONLY_UPDATE_NOTE

/** The "Change photo" choice that pins the photo on screen. */
const NEVER = 'never'

const SECTIONS = [
  ['photos', 'Background'],
  ['widgets', 'Widgets'],
  ['general', 'General'],
  ['permissions', 'Permissions'],
  ['account', 'Account'],
] as const

export type SectionId = (typeof SECTIONS)[number][0]

type PhotosSectionProps = {
  background: Background
  currentId: string | null
  onBackgroundChange: (background: Background) => void
  onChange: (settings: Settings) => void
  onSelectPhoto: (id: string) => void
  photos: readonly Photo[]
  saveOutcome?: StorageItemOptions
  settings: Settings
}

type BackgroundSectionProps = {
  background: Background
  currentId: string | null
  onChange: (background: Background) => void
  onPreviewColour?: (colour: string | null) => void
  onSelectPhoto: (id: string) => void
  onSettingsChange: (settings: Settings) => void
  photos: readonly Photo[]
  saveOutcome?: StorageItemOptions
  settings: Settings
}

function BackgroundSection({
  background,
  currentId,
  onChange,
  onPreviewColour,
  onSelectPhoto,
  onSettingsChange,
  photos,
  saveOutcome,
  settings,
}: BackgroundSectionProps) {
  const colourMode = displayKind(background) === 'colour'

  return (
    <>
      <section>
        <Choice<'colour' | 'photo'>
          choices={[
            { label: 'Photo', value: 'photo' },
            { label: 'Colour', value: 'colour' },
          ]}
          label="Background"
          onChange={(kind) => {
            onPreviewColour?.(null)
            onChange({
              ...background,
              colour: background.colour || DEFAULT_BACKGROUND.colour,
              kind,
            })
          }}
          value={displayKind(background)}
        />
      </section>
      {colourMode ? (
        <ColourPicker
          label="Background colour"
          onChange={(colour) => onChange({ ...background, colour })}
          onPreview={onPreviewColour}
          value={background.colour}
        />
      ) : (
        <PhotosSection
          background={background}
          currentId={currentId}
          onBackgroundChange={onChange}
          onChange={onSettingsChange}
          onSelectPhoto={onSelectPhoto}
          photos={photos}
          saveOutcome={saveOutcome}
          settings={settings}
        />
      )}
    </>
  )
}

function PhotosSection({
  background,
  currentId,
  onBackgroundChange,
  onChange,
  onSelectPhoto,
  photos,
  saveOutcome,
  settings,
}: PhotosSectionProps) {
  const cycling = settings.photos
  const pinned = cycling.mode === 'pinned'
  const tags = useMemo(() => availableTags(photos), [photos])
  const favourites = useFavourites(saveOutcome)
  const own = useOwnPhotos().photos ?? []
  const ownIds = own.map(({ id }) => id)
  // Without an own photo there is nothing to choose between.
  const choice = own.length > 0 ? photoChoice(background) : 'lander'
  const fallback = photos.length === 1 && photos[0]?.id === 'fallback'
  const hasFavourite = fallback
    ? favourites.value.ids.length > 0
    : presentFavourites(favourites.value.ids, [...photos, ...own]).length > 0
  const pool = poolFor({
    choice,
    favourites: favourites.value.ids,
    favouritesOnly: background.favouritesOnly,
    own: ownIds,
    photos,
    tags: cycling.tags,
  })
  const favouritesGone = favourites.loaded && pool.favouritesGone

  const tagsLabel = useId()

  const update = (changes: Partial<PhotoSettings>) =>
    onChange({ ...settings, photos: { ...cycling, ...changes } })

  return (
    <>
      <section aria-labelledby="cycling-heading">
        <h3 id="cycling-heading">Cycling</h3>
        <Choice<Frequency | typeof NEVER>
          choices={[
            ...FREQUENCIES.map((id) => ({ label: FREQUENCY_LABELS[id], value: id })),
            { label: 'Never', value: NEVER },
          ]}
          label="Change photo"
          onChange={(choice) =>
            choice === NEVER
              ? update({ mode: 'pinned', pinnedId: currentId })
              : update({ frequency: choice, mode: 'cycle' })
          }
          value={pinned ? NEVER : cycling.frequency}
        />
        {!pinned && !background.favouritesOnly && own.length > 0 && (
          <Choice<PhotoChoice>
            choices={PHOTO_CHOICES.map((id) => ({ label: w(`photos.cycle.${id}`), value: id }))}
            label={w('photos.cycle')}
            onChange={(chosen) => onBackgroundChange({ ...background, photos: chosen })}
            value={choice}
          />
        )}
        {/* Tags are kept while a photo is held with Never, for when cycling resumes. */}
        {!pinned && !background.favouritesOnly && choice !== 'own' && tags.length > 0 && (
          <div class="settings__row settings__row--wrap">
            <span id={tagsLabel}>Tags</span>
            <MultiSelect
              allLabel="All"
              labelId={tagsLabel}
              onChange={(chosen) => update({ tags: chosen })}
              options={tags.map(({ name, slug }) => ({ label: name, value: slug }))}
              value={cycling.tags}
            />
          </div>
        )}
        {pinned && (
          <p class="settings__note">
            This photo is held.{' '}
            <button class="settings__link" onClick={() => update({ mode: 'cycle' })} type="button">
              Resume cycling
            </button>
          </p>
        )}
        <Switch
          checked={background.favouritesOnly}
          disabled={!favourites.loaded || (!hasFavourite && !background.favouritesOnly)}
          label="Favourites only"
          onChange={(favouritesOnly) => onBackgroundChange({ ...background, favouritesOnly })}
        />
        {!hasFavourite && !background.favouritesOnly && favourites.loaded && (
          <p class="settings__note">Mark photos with the heart to use this.</p>
        )}
        {favouritesGone && (
          <p class="settings__note">
            {pool.source === 'own'
              ? w('photos.favouritesGone')
              : pool.source === 'tags'
                ? 'None of your favourites are on the site right now, so photos matching your selected Tags are cycled.'
                : 'None of your favourites are on the site right now, so every photo is cycled.'}
          </p>
        )}
        <Switch
          checked={settings.dim}
          label="Dim the photo"
          onChange={(dim) => onChange({ ...settings, dim })}
        />
      </section>

      <OwnPhotosSection />

      {photos.length === 0 && <p class="settings__note">Loading photos…</p>}
      {(photos.length > 1 || own.length > 0) && (
        <Gallery
          currentId={currentId}
          initialTag={cycling.tags.length === 1 ? (cycling.tags[0] ?? null) : null}
          // Remounted when the cycled photos change, so the filter follows them.
          key={`${choice} ${cycling.tags.join(' ')}`}
          mineFirst={choice === 'own'}
          onSelect={onSelectPhoto}
          photos={photos}
          saveOutcome={saveOutcome}
        />
      )}
    </>
  )
}

type SectionProps = {
  onChange: (settings: Settings) => void
  settings: Settings
}

function GeneralSection({ onChange, settings }: SectionProps) {
  return (
    <section>
      <Choice<FontId>
        choices={FONT_IDS.map((id) => ({ label: FONTS[id].label, value: id }))}
        label="Font"
        onChange={(font) => onChange({ ...settings, font })}
        value={settings.font}
      />
    </section>
  )
}

/**
 * The settings without any cycled tag that no photo carries. They may have been synced from a
 * device with a newer manifest, or the photos may have lost them; either way they filter
 * nothing and there is no chip to clear them by. Every section writes from these, so the next
 * change clears them. Left alone while the photos load, when no tag is known yet.
 */
function useKnownTags(settings: Settings, photos: readonly Photo[]): Settings {
  const { tags } = settings.photos
  const known =
    photos.length === 0
      ? tags
      : tags.filter((slug) => photos.some((photo) => photo.tags.some((tag) => tag.slug === slug)))
  const changed = known.length !== tags.length
  return useMemo(
    () => (changed ? { ...settings, photos: { ...settings.photos, tags: known } } : settings),
    // `known` is rebuilt on every render; its length changing is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, changed],
  )
}

type SettingsPanelProps = {
  /** Seeded account presentation for Storybook; production pages leave these unset. */
  accountPreview?: {
    deleteOpen?: boolean
    error?: string
    state?: AccountState
    sync?: SyncStatus
  }
  background?: Background
  backgroundLoaded?: boolean
  backgroundReadOnly?: boolean
  currentId: string | null
  /** The section to open on, when there is no tour to say. */
  initialSection?: SectionId
  onBackgroundChange?: (background: Background) => void
  onChange: (settings: Settings) => void
  onClose: () => void
  onPreviewColour?: (colour: string | null) => void
  onSelectPhoto?: (id: string) => void
  /** Signing in is the page's: it covers the settings too. */
  onSignIn?: () => void
  permissionsBookmarks?: BookmarksPort
  permissionsConsentState?: boolean
  permissionsFirefox?: boolean
  permissionsLocationState?: PermissionState
  /** Every photo in the manifest, for the gallery. */
  photos: readonly Photo[]
  /**
   * The settings were written by a newer version of the page, which would lose something if
   * this one saved over them: they can be looked at and not changed.
   */
  readOnly?: boolean
  /** Where focus returns when opened from a welcome or callout that has since gone. */
  returnTo?: () => HTMLElement | null
  saveOutcome?: StorageItemOptions
  settings: Settings
  /** Stops to walk through, one note beside the panel at a time; see onboarding/callouts. */
  tour?: readonly SettingsStop[]
  /** As for `PageTour`: whether a stray press asks before ending the tour. */
  tourAsks?: boolean
  /**
   * Where the tour is on the page before it comes here: the stops already shown, and how many
   * there are in all, so that the first stop here reads "6 of 7" and not "1 of 2". Without it
   * the panel's stops are counted alone.
   */
  tourProgress?: { before: number; total: number }
  /**
   * What the tour has after its last stop here, instead of ending. Closing the panel at that stop
   * goes there too.
   */
  tourThen?: () => void
  /** The Widgets on the page, for their section. */
  widgets?: WidgetsSectionProps
}

/** Settings, in the popover corner above the controls. Opened with the gear button. */
export function SettingsPanel({
  accountPreview,
  background = DEFAULT_BACKGROUND,
  backgroundLoaded = true,
  backgroundReadOnly = false,
  currentId,
  initialSection = 'photos',
  onBackgroundChange = () => {},
  onChange,
  onClose,
  onPreviewColour,
  onSelectPhoto = () => {},
  onSignIn = () => {},
  permissionsBookmarks,
  permissionsConsentState,
  permissionsFirefox,
  permissionsLocationState,
  photos,
  readOnly = false,
  returnTo,
  saveOutcome,
  settings,
  tour = [],
  tourAsks = true,
  tourProgress,
  tourThen,
  widgets,
}: SettingsPanelProps) {
  const known = useKnownTags(settings, photos)
  const readOnlyId = useId()
  const { markSeen: markPhotosSeen, seen: photosSeen } = useSeen('photos')
  // Carrying on from the tour on the page, focus is on the note's button, where the last stop had
  // it, and not on Close, which one more Enter would press.
  const carryingOn = tourProgress !== undefined && tour.length > 0
  // Read as it closes, by when the step below is known.
  const goesOn = useRef(false)
  const closePanel = useCallback(
    () => (goesOn.current && tourThen ? tourThen() : onClose()),
    [onClose, tourThen],
  )
  const { close, container } = usePopover(closePanel, { keepFocus: carryingOn, returnTo })
  const body = useRef<HTMLDivElement>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const [section, setSection] = useState<SectionId>(tour[0]?.section ?? initialSection)
  // Where the tour has got to; null when there is none, or once it is over.
  const [step, setStep] = useState<number | null>(tour.length > 0 ? 0 : null)
  const [asking, setAsking] = useState(false)
  const leaveAnswer = useRef<'leave' | 'stay' | null>(null)
  const stop = step === null ? undefined : tour[step]
  // These sections are not the settings': whether they can be changed is not up to who wrote those.
  const isOwn = section === 'permissions' || section === 'widgets' || section === 'account'
  useEffect(() => {
    if (asking || !leaveAnswer.current) return
    const choice = leaveAnswer.current
    leaveAnswer.current = null
    if (choice === 'stay') {
      document.querySelector<HTMLElement>('.settings .callout__action')?.focus()
    } else {
      close.current?.focus()
      setStep(null)
    }
  }, [asking, close])
  useStrayPress(
    tourAsks && carryingOn && stop !== undefined,
    () => container.current,
    () => setAsking(true),
  )
  useEffect(() => {
    if (carryingOn) container.current?.querySelector<HTMLElement>('.callout__action')?.focus()
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Each section starts at rest, from the top. The tour follows along: opening a section it
  // has a stop for moves it there.
  const show = (id: SectionId) => {
    setSection(id)
    if (body.current) body.current.scrollTop = 0
    const index = tour.findIndex((callout) => callout.section === id)
    if (index !== -1) setStep((at) => (at === null ? null : index))
  }

  useEffect(() => {
    if (section === 'photos' && photosSeen === false) void markPhotosSeen()
  }, [section, photosSeen, markPhotosSeen])

  // The tour ends with Done, or Dismiss: focus was on the note's button, which goes, so it goes to
  // the panel's Close button and not the page behind it.
  const endTour = () => {
    if (document.activeElement?.closest('.callout, .dialog')) close.current?.focus()
    setStep(null)
  }

  const nextStop = step === null ? undefined : tour[step + 1]
  goesOn.current = stop !== undefined && nextStop === undefined
  // "Next" acts after its note has faded: not if a section was opened by hand meanwhile.
  const latestSection = useRef(section)
  latestSection.current = section

  // Arrow keys move between tabs, as in any tab list; Tab moves on to the section.
  const onTabKeyDown = (event: KeyboardEvent, index: number) => {
    const last = SECTIONS.length - 1
    const target = {
      ArrowDown: index + 1,
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      End: last,
      Home: 0,
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const wrapped = (target + SECTIONS.length) % SECTIONS.length
    const next = SECTIONS[wrapped]
    if (!next) return
    show(next[0])
    tabs.current[wrapped]?.focus()
  }

  return (
    <div aria-label="Settings" class="popover settings" ref={container} role="dialog">
      {/* Inside the panel, so a press on it isn't a click outside. */}
      {stop && step !== null && (
        <Callout
          action={
            nextStop
              ? {
                  label: COPY['tour.next'],
                  onClick: () => {
                    if (latestSection.current === section) show(nextStop.section)
                  },
                }
              : tourThen
                ? { label: COPY['tour.next'], onClick: tourThen }
                : { label: COPY['tour.done'], onClick: endTour }
          }
          body={stop.body}
          class="callout--tour"
          onDismiss={endTour}
          progress={`${(tourProgress?.before ?? 0) + step + 1} of ${tourProgress?.total ?? tour.length}`}
          title={stop.title}
        />
      )}
      <header class="popover__header">
        <h2>Settings</h2>
        <button
          aria-label="Close settings"
          class="popover__close"
          onClick={closePanel}
          ref={close}
          type="button"
        >
          <CloseIcon />
        </button>
      </header>

      {readOnly && !isOwn && (
        <p class="settings__note settings__readonly" id={readOnlyId}>
          {UPDATE_TO_CHANGE}
        </p>
      )}

      <div class="settings__layout">
        <div aria-orientation="vertical" class="settings__nav" role="tablist">
          {SECTIONS.map(([id, label], index) => (
            <button
              aria-controls="settings-section"
              aria-selected={section === id}
              class="settings__tab"
              id={`settings-tab-${id}`}
              key={id}
              onClick={() => show(id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              ref={(el) => {
                tabs.current[index] = el
              }}
              role="tab"
              tabIndex={section === id ? 0 : -1}
              type="button"
            >
              {label}
              {id === 'photos' && photosSeen === false && <NewMark />}
            </button>
          ))}
        </div>

        <div
          aria-labelledby={`settings-tab-${section}`}
          class="settings__body"
          id="settings-section"
          ref={body}
          role="tabpanel"
        >
          {/* Switches every control in the section off at once; the tabs stay, to look around. */}
          {section === 'photos' && backgroundReadOnly && !readOnly && (
            <p class="settings__note settings__readonly" id={readOnlyId}>
              {UPDATE_TO_CHANGE}
            </p>
          )}
          {section === 'widgets' && widgets && (
            <div class="settings__widgets">
              <WidgetsSection {...widgets} />
            </div>
          )}
          {section === 'permissions' && (
            <PermissionsSection
              bookmarks={permissionsBookmarks}
              consentState={permissionsConsentState}
              firefox={permissionsFirefox}
              locationState={permissionsLocationState}
            />
          )}
          {section === 'account' && (
            <AccountSection
              deleteOpenInitially={accountPreview?.deleteOpen}
              errorInitially={accountPreview?.error}
              onSignIn={onSignIn}
              stateOverride={accountPreview?.state}
              syncOverride={accountPreview?.sync}
            />
          )}
          {!isOwn && (
            <fieldset
              aria-describedby={
                readOnly || (section === 'photos' && backgroundReadOnly) ? readOnlyId : undefined
              }
              class="settings__fieldset"
              disabled={
                readOnly || (section === 'photos' && (backgroundReadOnly || !backgroundLoaded))
              }
            >
              {section === 'photos' && (
                <BackgroundSection
                  background={background}
                  currentId={currentId}
                  onChange={(next) => {
                    if (backgroundLoaded) onBackgroundChange(next)
                  }}
                  onPreviewColour={onPreviewColour}
                  onSelectPhoto={onSelectPhoto}
                  onSettingsChange={onChange}
                  photos={photos}
                  saveOutcome={saveOutcome}
                  settings={known}
                />
              )}
              {section === 'general' && <GeneralSection onChange={onChange} settings={known} />}
            </fieldset>
          )}
        </div>
      </div>
      {asking && stop && (
        <Welcome
          tourLeave={{
            onLeave: () => {
              leaveAnswer.current = 'leave'
              setAsking(false)
            },
            onStay: () => {
              leaveAnswer.current = 'stay'
              setAsking(false)
            },
          }}
        />
      )}
    </div>
  )
}
