import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { account } from '@/account/account'
import { useOpenSignIn } from '@/account/openSignIn'
import { SignInDialog } from '@/account/SignInDialog'
import { useSignedIn } from '@/account/useSignedIn'
import { readableInk } from '@/backdrop/readableInk'
import { displayKind } from '@/backdrop/storage'
import { useBackground } from '@/backdrop/useBackground'
import { AddMenuControlProvider } from '@/components/AddMenu/useAddMenuControl'
import { Background } from '@/components/Background/Background'
import { Callout } from '@/components/Callout/Callout'
import { PageNews } from '@/components/Callout/PageNews'
import { PageSignInInvite } from '@/components/Callout/PageSignInInvite'
import { PageTour } from '@/components/Callout/PageTour'
import { Controls } from '@/components/Controls/Controls'
import { EditModeProvider } from '@/components/EditMode/useEditMode'
import { Notice } from '@/components/Notice/Notice'
import { PhotoCredit } from '@/components/PhotoCredit/PhotoCredit'
import { PhotoInfo } from '@/components/PhotoInfo/PhotoInfo'
import { type SectionId, SettingsPanel } from '@/components/SettingsPanel/SettingsPanel'
import { Slots } from '@/components/Slots/Slots'
import { useSlotRoom } from '@/components/Slots/useSlotRoom'
import { UpgradeDialog } from '@/components/UpgradeDialog/UpgradeDialog'
import { Welcome } from '@/components/Welcome/Welcome'
import { useLayout } from '@/layout/useLayout'
import { answerWelcome } from '@/onboarding/answerWelcome'
import { NEWS, type SettingsStop } from '@/onboarding/callouts'
import { dismissNews } from '@/onboarding/dismissNews'
import { onboardingItem } from '@/onboarding/storage'
import { findTarget } from '@/onboarding/target'
import { SETTINGS_TOUR } from '@/onboarding/tour'
import { useInvite } from '@/onboarding/useInvite'
import { useNews } from '@/onboarding/useNews'
import { recordSeen } from '@/onboarding/useSeen'
import { preloadNext } from '@/photos/image'
import { useOneUndo } from '@/photos/own/useOneUndo'
import { usePhotoCatalog } from '@/photos/usePhotoCatalog'
import { usePhotoRotation } from '@/photos/usePhotoRotation'
import { usePruneIcons } from '@/quickDial/usePruneIcons'
import { fontStack } from '@/settings/fonts'
import { settingsItem } from '@/settings/storage'
import { useStorageItem } from '@/settings/useStorageItem'
import { startSync, syncClient, useSyncStatus } from '@/sync/client'
import { FirstSignInChoice } from '@/sync/FirstSignInChoice'
import { useCalendars } from '@/widgets/Calendar/useCalendars'
import { usePruneReadings } from '@/widgets/Weather/usePruneReadings'
import type { PageValueName, PageValues } from '@/widgetSystem/definition'
import { pageValues } from '@/widgetSystem/fromSettings'
import { OptionsPopoverProvider } from '@/widgetSystem/useOptionsPopover'
import { RemovalProvider, useRemovalController } from '@/widgetSystem/useRemoval'

/** The popovers share the corner above the controls, so only one is open at a time. */
type Popover = 'info' | 'settings' | null

/**
 * How the settings were opened: on which section, and whether with the last stops of the tour
 * (where the tour has got to on the page, for the count).
 */
type SettingsEntry = {
  section: SectionId
  tour: { before: number; stops?: readonly SettingsStop[]; total: number } | false
}

const FROM_GEAR: SettingsEntry = { section: 'photos', tour: false }

/** How long the welcome waits for a new sign-in's first sync. */
const HEARING_MS = 5_000

/** How long "Couldn't save that" stays, unless it is dismissed or a save goes through first. */
const SAVE_FAILED_MS = 8_000

export function App() {
  // Whether to say so, and how many have failed: each failure starts the 8 seconds over.
  const [saveFailed, setSaveFailed] = useState(false)
  const [saveFailures, setSaveFailures] = useState(0)
  const saveRejected = useCallback(() => {
    setSaveFailed(true)
    setSaveFailures((count) => count + 1)
  }, [])
  // From either item: the next save that goes through, whichever it is, clears the line.
  const saveOutcome = {
    onRejected: saveRejected,
    onSaved: () => setSaveFailed(false),
  }
  // Read-only when a newer version of the page wrote the settings: nothing here saves over them.
  const [settings, setSettings, settingsLoaded, settingsReadOnly] = useStorageItem(
    settingsItem,
    saveOutcome,
  )
  const background = useBackground(saveOutcome)
  // The Layout is the stored one, or worked out from the settings while there is none. Only
  // right once the stored settings have loaded, as the hook starts from the defaults.
  const {
    commit: commitLayout,
    layout,
    loaded: layoutLoaded,
    readOnly: layoutReadOnly,
  } = useLayout(settings, saveOutcome)
  // Counted for the sign-in invite, which comes after an edit made here and not after an arrival.
  const edits = useRef<ReturnType<typeof commitLayout>[]>([])
  const commit = useCallback(
    (next: typeof layout) => {
      const saving = commitLayout(next)
      edits.current.push(saving)
      return saving
    },
    [commitLayout],
  )
  // Readings no Weather uses are forgotten once both are known: before that the Layout is the
  // one worked out from the defaults, which has no Weather. Read-only settings count as well as
  // a read-only Layout: with no Layout stored, newer settings are read as the defaults, and a
  // newer device may have a Weather. A local clean-up: it writes nothing to the synced storage,
  // and nothing to the Layout.
  // Taking a Widget out and putting it back. Its Undo is the page's one notice, below.
  const { hasRoom, onMeasure, roomToMove } = useSlotRoom()
  const removal = useRemovalController({
    commit,
    hasRoom,
    layout,
    loaded: settingsLoaded && layoutLoaded,
    readOnly: layoutReadOnly,
    saveFailures,
  })
  const undoNotice = useOneUndo(removal.notice)
  usePruneReadings(layout, {
    loaded: settingsLoaded && layoutLoaded,
    readOnly: layoutReadOnly || settingsReadOnly,
  })
  useCalendars(layout, {
    commit,
    loaded: settingsLoaded && layoutLoaded,
    readOnly: layoutReadOnly || settingsReadOnly,
  })
  usePruneIcons(settingsLoaded && layoutLoaded)
  const [onboarding, setOnboarding, , onboardingReadOnly] = useStorageItem(
    onboardingItem,
    saveOutcome,
  )
  const invite = useInvite()
  const signedIn = useSignedIn()
  useEffect(() => {
    if (!signedIn || !onboarding?.welcomed) return
    // Only once the welcome's answer is stored: until then its record stays on this device.
    void onboardingItem
      .getValue()
      .then((stored) => stored?.welcomed && recordSeen(['accounts', 'sign-in-invite']))
      .catch(saveRejected)
  }, [onboarding, saveRejected, signedIn])
  const [signingIn, setSigningIn] = useState(false)
  const signIn = useCallback(() => setSigningIn(true), [])
  // The tour's last stop, once the others are done: where it is in the tour.
  const [lastStop, setLastStop] = useState<string | null>(null)
  const [popover, setPopover] = useState<Popover>(null)
  const [entry, setEntry] = useState<SettingsEntry>(FROM_GEAR)
  const [photoLoading, setPhotoLoading] = useState(false)
  // Whether the guided tour of the page is running: started by the welcome's "Show me around", in
  // this tab only. Nothing about it is stored; the welcome's answer is the one thing written.
  const [touring, setTouring] = useState(false)
  const [walkingNews, setWalkingNews] = useState(false)
  const [quietInfo, setQuietInfo] = useState(false)
  const [previewColour, setPreviewColour] = useState<string | null>(null)
  // Which page to keep is asked before anything else is: the welcome, the tour and the news wait.
  const { lastSyncedAt, needsChoice } = useSyncStatus()
  useEffect(startSync, [])
  // Wait for the stored settings: the fallback is every-visit, which would move the photo on
  // in every new tab regardless of the setting.
  const photoBackground = background.loaded && displayKind(background.value) === 'photo'
  const { next, onSettled, onUnreadable, photo, photos, select, upcoming, waiting } =
    usePhotoRotation(settingsLoaded && photoBackground ? settings.photos : null)
  const catalog = usePhotoCatalog(popover === 'settings' && !photoBackground)
  const availablePhotos = photoBackground ? photos : catalog

  const toggle = (which: Exclude<Popover, null>) => {
    setQuietInfo(false)
    setPopover((open) => (open === which ? null : which))
  }
  const close = useCallback(() => {
    setQuietInfo(false)
    setPopover(null)
  }, [])
  const tourTotal = entry.tour ? entry.tour.total : 0
  const endInSignIn = useCallback(() => {
    close()
    setLastStop(`${tourTotal} of ${tourTotal}`)
  }, [close, tourTotal])
  const openSettings = (how: SettingsEntry) => {
    setEntry(how)
    setPopover('settings')
  }
  useOpenSignIn(signIn)

  // Opening the settings ends the tour of the page (its last stops come to the panel by
  // `onFinish` below, which has ended it already).
  useEffect(() => {
    if (popover === 'settings') setTouring(false)
  }, [popover])

  // A walk the question interrupts is offered again, from its note.
  useEffect(() => {
    if (needsChoice) setWalkingNews(false)
  }, [needsChoice])

  useEffect(() => {
    if (!photoBackground && popover === 'info') setPopover(null)
  }, [photoBackground, popover])

  // Out of the way while a popover has the corner, and until the welcome has been answered.
  // A note at a thing on the page is placed by the Layout, so it waits for it as the Widgets do.
  // Not alongside the tour, which is the one note a new install sees.
  const news = useNews(
    (popover === null || (walkingNews && popover === 'info')) &&
      layoutLoaded &&
      !touring &&
      !needsChoice &&
      !onboardingReadOnly
      ? onboarding
      : null,
    settingsLoaded ? settings : null,
  )
  const hadNews = useRef(false)
  if (news) hadNews.current = true
  const canInvite =
    !onboardingReadOnly &&
    signedIn === false &&
    onboarding?.welcomed === true &&
    !onboarding.dismissed.includes('sign-in-invite')
  const invited =
    invite.offered &&
    !hadNews.current &&
    !NEWS.some((note) => !note.offered && !onboarding?.dismissed.includes(note.id))
  const inviteReady =
    canInvite &&
    (invited || lastStop !== null) &&
    settingsLoaded &&
    layoutLoaded &&
    !settingsReadOnly &&
    !layoutReadOnly &&
    popover === null &&
    !touring &&
    !needsChoice &&
    !signingIn &&
    undoNotice === null
  const dismiss = (id: string) => {
    if (onboarding) setOnboarding(dismissNews(onboarding, id))
  }

  // Someone who signs in from the welcome may have an account that has had it answered: the page
  // waits a moment to hear, so that the welcome does not come back only to go again.
  const [hearing, setHearing] = useState(false)
  useEffect(() => {
    if (!hearing) return
    if (lastSyncedAt !== null) return setHearing(false)
    const timer = setTimeout(() => setHearing(false), HEARING_MS)
    return () => clearTimeout(timer)
  }, [hearing, lastSyncedAt])

  // While a photo is pinned, → pins the next one instead, so the next tab keeps it too.
  const showNext = () => {
    void (async () => {
      const id = await next()
      // The photo moves on; the settings, which would say which, are not this version's to write.
      if (settingsReadOnly) return
      const latest = await settingsItem.getValue()
      if (id && latest.photos.mode === 'pinned' && latest.photos.pinnedId !== id) {
        setSettings({ ...latest, photos: { ...latest.photos, pinnedId: id } })
      }
    })()
  }

  // Picking a photo always returns to cycling. Without this, a photo picked while held would
  // appear only in this tab and the next tab would restore the held `pinnedId`.
  const selectPhoto = (id: string) => {
    void (async () => {
      // A photo that cannot be had leaves the one that is held.
      if (!(await select(id)) || settingsReadOnly) return
      const latest = await settingsItem.getValue()
      if (latest.photos.mode === 'pinned') {
        setSettings({ ...latest, photos: { ...latest.photos, mode: 'cycle' } })
      }
    })()
  }

  // The shared 24-hour switch in a Widget's options is the page's `clock.hour12`: the one setting
  // a Widget's options write, and the one phase 2 may write to the settings' Clock block. Laid
  // over the settings as stored now, so what another tab changed meanwhile is not saved over.
  const setPageValue = <N extends PageValueName>(name: N, value: PageValues[N]) => {
    void (async () => {
      if (settingsReadOnly) return
      const latest = await settingsItem.getValue()
      setSettings({ ...latest, clock: { ...latest.clock, [name]: value } })
    })()
  }

  useEffect(() => {
    if (saveFailures === 0) return
    const timer = setTimeout(() => setSaveFailed(false), SAVE_FAILED_MS)
    return () => clearTimeout(timer)
  }, [saveFailures])

  // Before paint, so the clock is never drawn in one font and then redrawn in another.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--font-display', fontStack(settings.font))
  }, [settings.font])

  return (
    <EditModeProvider canChange={!layoutReadOnly}>
      <AddMenuControlProvider>
        <main
          class="app"
          data-ink={
            photoBackground
              ? 'light'
              : background.loaded
                ? readableInk(previewColour ?? background.value.colour) === '#111'
                  ? 'dark'
                  : 'light'
                : undefined
          }
        >
          {background.loaded && !photoBackground && (
            <Background colour={previewColour ?? background.value.colour} />
          )}
          {photoBackground && photo && (
            <Background
              dim={settings.dim}
              onLoad={() => {
                if (upcoming) preloadNext(upcoming)
              }}
              onLoadingChange={setPhotoLoading}
              onSettled={onSettled}
              onUnreadable={onUnreadable}
              photo={photo}
            />
          )}
          {needsChoice && (
            <FirstSignInChoice
              choose={(choice) => syncClient.choose(choice)}
              signOut={() => account.signOut()}
            />
          )}
          {/*
          News is before the Widgets and the Bottom bar in the document, so a keyboard comes to it
          first; it takes no focus when it appears. One about the settings sits at a fixed spot
          (`callout--<section>`). One about a thing on the page is placed beside it by script and
          is not drawn while the thing is not there, so it is placed again when the Layout moves
          it. Whatever it does, it does not touch the Layout.
        */}
          {news?.section !== undefined && (
            <Callout
              action={{
                label: 'Set up',
                onClick: () => {
                  dismiss(news.id)
                  openSettings({ section: news.section, tour: false })
                },
              }}
              body={news.body}
              class={`callout--${news.section}`}
              key={news.id}
              onDismiss={() => dismiss(news.id)}
              title={news.title}
            />
          )}
          {news?.target !== undefined && (
            <PageNews
              closeInfo={() => {
                setQuietInfo(false)
                setPopover((open) => (open === 'info' ? null : open))
              }}
              dismiss={dismiss}
              layout={layout}
              news={news}
              onWalkChange={setWalkingNews}
              openInfo={() => {
                setQuietInfo(true)
                setPopover('info')
              }}
              openSettings={(section, tour) => openSettings({ section, tour })}
              signIn={signIn}
            />
          )}
          {/*
          The guided tour of the page, in the same place in the document as the news, so with the
          same Tab order; its notes take no focus either. It waits for the Layout, as the news
          does, and for the settings: the stops it has depend on what the page draws.
        */}
          {touring && !needsChoice && settingsLoaded && layoutLoaded && popover !== 'settings' && (
            <PageTour
              after={signedIn === false ? 1 : 0}
              closeInfo={() => {
                setQuietInfo(false)
                setPopover((open) => (open === 'info' ? null : open))
              }}
              edits={edits}
              layout={layout}
              onEnd={() => setTouring(false)}
              onFinish={(plan) => {
                setTouring(false)
                openSettings({
                  section: 'photos',
                  tour: { before: plan.shown, total: plan.total },
                })
              }}
              openInfo={() => {
                setQuietInfo(true)
                setPopover('info')
              }}
            />
          )}
          {/*
          Stored settings and the stored Layout land a beat after the first paint. Drawing the
          defaults and then correcting them is a visible jolt — a clock that jumps fonts, say —
          and the Layout worked out from the defaults would put the wrong Widgets in the wrong
          places, so anything that depends on them waits for both. The photo already does:
          usePhotoRotation is held back until the settings are known.
        */}
          <OptionsPopoverProvider
            commit={commit}
            layout={layout}
            loaded={settingsLoaded && layoutLoaded}
            onOpen={close}
            onPageValueChange={setPageValue}
            // The corner above the controls is for one popover at a time; this one sits by its Widget.
            otherOpen={popover !== null}
            page={pageValues(settings)}
            pageValuesDisabled={!settingsLoaded || settingsReadOnly}
          >
            <PageSignInInvite
              counts={!touring && !walkingNews}
              // As the tour's last stop it ends nothing: the invite is still to come, once.
              dismiss={(id) => (invited ? dismiss(id) : setLastStop(null))}
              edits={edits}
              layout={layout}
              onEdited={() => {
                setLastStop(null)
                if (canInvite) invite.earn()
              }}
              progress={invited ? undefined : (lastStop ?? undefined)}
              ready={inviteReady}
              signIn={signIn}
            />
            <RemovalProvider value={removal.controls}>
              {settingsLoaded && layoutLoaded && (
                <Slots
                  commit={commit}
                  layout={layout}
                  onMeasure={onMeasure}
                  page={pageValues(settings)}
                />
              )}
            </RemovalProvider>
          </OptionsPopoverProvider>
          {photoBackground && photo && <PhotoCredit photo={photo} />}
          {photoBackground && photo && popover === 'info' && (
            <PhotoInfo onClose={close} photo={photo} quiet={quietInfo} saveOutcome={saveOutcome} />
          )}
          {popover === 'settings' && (
            <SettingsPanel
              background={background.value}
              backgroundLoaded={background.loaded}
              backgroundReadOnly={background.readOnly}
              currentId={photoBackground ? (photo?.id ?? null) : null}
              initialSection={entry.section}
              onBackgroundChange={background.set}
              onChange={setSettings}
              onClose={close}
              onPreviewColour={setPreviewColour}
              onSelectPhoto={selectPhoto}
              onSignIn={signIn}
              photos={availablePhotos}
              readOnly={settingsReadOnly}
              returnTo={() => findTarget('settings')}
              saveOutcome={saveOutcome}
              settings={settings}
              tour={entry.tour && !needsChoice ? (entry.tour.stops ?? SETTINGS_TOUR) : undefined}
              // An update's walk brings its own stops.
              tourAsks={!(entry.tour && entry.tour.stops)}
              tourProgress={entry.tour || undefined}
              tourThen={
                entry.tour && !entry.tour.stops && signedIn === false ? endInSignIn : undefined
              }
              widgets={{
                commit,
                hasRoom,
                layout,
                loaded: settingsLoaded && layoutLoaded,
                onPageValueChange: setPageValue,
                onRemove: removal.controls.remove,
                page: pageValues(settings),
                pageValuesDisabled: !settingsLoaded || settingsReadOnly,
                roomToMove,
              }}
            />
          )}
          <UpgradeDialog
            blocked={needsChoice || signingIn || hearing || onboarding?.welcomed === false}
            onSignIn={signIn}
          />
          {onboarding && !onboarding.welcomed && !needsChoice && !signingIn && !hearing && (
            <Welcome
              // Answers nothing yet: only Close skips the tour.
              onSignIn={signedIn === false ? signIn : undefined}
              onSkip={() => setOnboarding(answerWelcome(onboarding))}
              onTour={() => {
                setOnboarding(answerWelcome(onboarding))
                setTouring(true)
              }}
            />
          )}
          {signingIn && !needsChoice && (
            <SignInDialog
              onClose={() => {
                setSigningIn(false)
                setLastStop(null)
                if (account.state.status === 'signed-in') setHearing(true)
              }}
            />
          )}
          {/* One notice, one live region: a refused save outranks a Widget that can be put back. */}
          <Notice
            {...(saveFailed || undoNotice === null
              ? {
                  message: saveFailed ? "Couldn't save that. Try again in a minute." : null,
                  onDismiss: () => setSaveFailed(false),
                }
              : undoNotice)}
          />
          <Controls
            busy={photoLoading || waiting}
            hasRoom={hasRoom}
            infoOpen={popover === 'info'}
            layout={layout}
            layoutLoaded={settingsLoaded && layoutLoaded}
            onCommit={commit}
            onNext={photoBackground ? showNext : undefined}
            onToggleInfo={photoBackground && photo ? () => toggle('info') : undefined}
            onToggleSettings={() => {
              setEntry(FROM_GEAR)
              toggle('settings')
            }}
            settingsOpen={popover === 'settings'}
          />
        </main>
      </AddMenuControlProvider>
    </EditModeProvider>
  )
}
