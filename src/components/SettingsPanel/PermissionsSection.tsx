import { useEffect, useId, useState } from 'preact/hooks'

import { bookmarksPort } from '@/bookmarks/port'
import type { BookmarksPort } from '@/bookmarks/types'
import {
  allowLocation,
  locationConsented,
  revokeLocation,
  watchLocationConsent,
} from '@/weather/consent'
import { BOOKMARKS_PERMISSION_REFUSAL_TEXT } from '@/widgets/Bookmarks/definition'

export type PermissionState = 'denied' | 'granted' | 'prompt' | 'unsupported'

type PermissionsSectionProps = {
  bookmarks?: BookmarksPort
  consentState?: boolean
  firefox?: boolean
  locationState?: PermissionState
}

export function PermissionsSection({
  bookmarks: bookmarksAccess = bookmarksPort,
  consentState,
  firefox = import.meta.env.BROWSER === 'firefox',
  locationState,
}: PermissionsSectionProps) {
  const [bookmarks, setBookmarks] = useState(false)
  const [location, setLocation] = useState<PermissionState>(locationState ?? 'unsupported')
  const [consent, setConsent] = useState(consentState ?? false)
  const [refused, setRefused] = useState<string | null>(null)
  const bookmarksRefusalId = useId()
  const consentRefusalId = useId()

  useEffect(() => {
    let active = true
    const updateBookmarks = () => {
      void bookmarksAccess
        .contains()
        .then((value) => active && setBookmarks(value))
        .catch(() => {})
    }
    if (bookmarksAccess.isSupported()) updateBookmarks()
    const unwatch = bookmarksAccess.watch(updateBookmarks)
    return () => {
      active = false
      unwatch()
    }
  }, [bookmarksAccess])

  useEffect(() => {
    if (locationState !== undefined) {
      setLocation(locationState)
      return
    }
    let active = true
    let status: PermissionStatus | undefined
    const update = () => {
      if (active && status) setLocation(status.state)
    }
    if (navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'geolocation' })
        .then((result) => {
          if (!active) return
          status = result
          setLocation(result.state)
          result.addEventListener('change', update)
        })
        .catch(() => setLocation('unsupported'))
    }
    return () => {
      active = false
      status?.removeEventListener('change', update)
    }
  }, [locationState])

  useEffect(() => {
    if (!firefox) return
    if (consentState !== undefined) {
      setConsent(consentState)
      return
    }
    let active = true
    const update = (value: boolean) => active && setConsent(value)
    void locationConsented().then(update)
    const unwatch = watchLocationConsent(update)
    return () => {
      active = false
      unwatch()
    }
  }, [consentState, firefox])

  const grantBookmarks = () => {
    setRefused(null)
    void bookmarksAccess
      .request()
      .then(async (granted) => {
        if (!granted) setRefused('bookmarks')
        else setBookmarks(await bookmarksAccess.contains())
      })
      .catch(() => setRefused('bookmarks'))
  }
  const revokeBookmarks = () => {
    void bookmarksAccess
      .remove()
      .then(() => bookmarksAccess.contains())
      .then(setBookmarks)
      .catch(() => {})
  }
  const refreshLocation = () => {
    void navigator.permissions
      .query({ name: 'geolocation' })
      .then((status) => setLocation(status.state))
      .catch(() => setLocation('unsupported'))
  }
  const grantLocation = () => {
    setRefused(null)
    navigator.geolocation.getCurrentPosition(refreshLocation, refreshLocation, {
      maximumAge: 0,
      timeout: 10000,
    })
  }
  const grantConsent = () => {
    setRefused(null)
    void allowLocation()
      .then(async (granted) => {
        if (!granted) setRefused('locationInfo')
        else setConsent(await locationConsented())
      })
      .catch(() => {})
  }
  const revokeConsent = () => {
    void revokeLocation()
      .then(() => locationConsented())
      .then(setConsent)
      .catch(() => {})
  }

  return (
    <ul class="permissions">
      <li class="permissions__row">
        <div>
          <span>Storage</span>
          <p>Keeps settings and caches on this device and in browser sync.</p>
        </div>
        <span>Required</span>
      </li>
      {bookmarksAccess.isSupported() && (
        <li class="permissions__row">
          <div>
            <span>Bookmarks</span>
            <p>Lets the Bookmarks Widget read this device's bookmarks.</p>
          </div>
          <span>{bookmarks ? 'Granted' : 'Not granted'}</span>
          <button
            aria-describedby={refused === 'bookmarks' ? bookmarksRefusalId : undefined}
            aria-label={`${bookmarks ? 'Revoke' : 'Grant'} Bookmarks`}
            class="chip"
            onClick={bookmarks ? revokeBookmarks : grantBookmarks}
            type="button"
          >
            {bookmarks ? 'Revoke' : 'Grant'}
          </button>
          {refused === 'bookmarks' && (
            <small id={bookmarksRefusalId}>{BOOKMARKS_PERMISSION_REFUSAL_TEXT}</small>
          )}
        </li>
      )}
      <li class="permissions__row">
        <div>
          <span>Location</span>
          <p>Lets Weather use your current location.</p>
        </div>
        <span>
          {location === 'granted' ? 'Granted' : location === 'denied' ? 'Blocked' : 'Not granted'}
        </span>
        {location === 'prompt' ? (
          <button aria-label="Grant Location" class="chip" onClick={grantLocation} type="button">
            Grant
          </button>
        ) : (
          (location === 'granted' || location === 'denied') && (
            <span>Change this in your browser's site settings.</span>
          )
        )}
      </li>
      {firefox && (
        <li class="permissions__row">
          <div>
            <span>Weather place</span>
            <p>Lets Weather send your place to its forecast service.</p>
          </div>
          <span>{consent ? 'Granted' : 'Not granted'}</span>
          <button
            aria-describedby={refused === 'locationInfo' ? consentRefusalId : undefined}
            aria-label={`${consent ? 'Revoke' : 'Grant'} Weather place`}
            class="chip"
            onClick={consent ? revokeConsent : grantConsent}
            type="button"
          >
            {consent ? 'Revoke' : 'Grant'}
          </button>
          {refused === 'locationInfo' && (
            <small id={consentRefusalId}>{BOOKMARKS_PERMISSION_REFUSAL_TEXT}</small>
          )}
        </li>
      )}
    </ul>
  )
}
