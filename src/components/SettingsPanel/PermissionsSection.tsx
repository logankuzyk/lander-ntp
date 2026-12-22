import { useEffect, useState } from 'preact/hooks'
import { browser } from 'wxt/browser'

import { bookmarksPort } from '@/bookmarks/port'
import { allowLocation, locationConsented } from '@/weather/consent'

type PermissionState = 'denied' | 'granted' | 'prompt' | 'unsupported'

const LOCATION_INFO = { data_collection: ['locationInfo'] } as Parameters<
  typeof browser.permissions.contains
>[0]

export function PermissionsSection() {
  const [bookmarks, setBookmarks] = useState(false)
  const [location, setLocation] = useState<PermissionState>('unsupported')
  const [consent, setConsent] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const firefox = import.meta.env.BROWSER === 'firefox'

  useEffect(() => {
    let active = true
    const updateBookmarks = () => {
      void bookmarksPort
        .contains()
        .then((value) => active && setBookmarks(value))
        .catch(() => {})
    }
    if (bookmarksPort.isSupported()) updateBookmarks()
    let unwatch = () => {}
    try {
      unwatch = bookmarksPort.watch(updateBookmarks)
    } catch {
      // Some browser test doubles expose the API without implementing its events.
    }
    return () => {
      active = false
      unwatch()
    }
  }, [])

  useEffect(() => {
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
  }, [])

  useEffect(() => {
    if (!firefox) return
    let active = true
    const update = () => void locationConsented().then((value) => active && setConsent(value))
    update()
    try {
      browser.permissions.onAdded.addListener(update)
      browser.permissions.onRemoved.addListener(update)
    } catch {
      // Some browser test doubles expose the permission API without its events.
    }
    return () => {
      active = false
      try {
        browser.permissions.onAdded.removeListener(update)
        browser.permissions.onRemoved.removeListener(update)
      } catch {
        // There was no event listener to remove.
      }
    }
  }, [firefox])

  const grantBookmarks = () => {
    setRefused(null)
    void bookmarksPort
      .request()
      .then((granted) => {
        if (!granted) setRefused('bookmarks')
        else setBookmarks(true)
      })
      .catch(() => setRefused('bookmarks'))
  }
  const revokeBookmarks = () => {
    void browser.permissions.remove({ permissions: ['bookmarks'] }).then(setBookmarks)
  }
  const grantLocation = () => {
    setRefused(null)
    navigator.geolocation.getCurrentPosition(
      () => setLocation('granted'),
      () => {},
      { maximumAge: 0, timeout: 10000 },
    )
  }
  const grantConsent = () => {
    setRefused(null)
    void allowLocation().then((granted) => {
      if (!granted) setRefused('locationInfo')
      else setConsent(true)
    })
  }
  const revokeConsent = () => {
    void browser.permissions.remove(LOCATION_INFO).then(setConsent)
  }

  return (
    <ul class="permissions">
      <li class="permissions__row">
        <div>
          <strong>Storage</strong>
          <p>Keeps settings and caches on this device and in browser sync.</p>
        </div>
        <span>Required</span>
      </li>
      {bookmarksPort.isSupported() && (
        <li class="permissions__row">
          <div>
            <strong>Bookmarks</strong>
            <p>Lets the Bookmarks Widget read this device's bookmarks.</p>
          </div>
          <span>{bookmarks ? 'Granted' : 'Not granted'}</span>
          <button onClick={bookmarks ? revokeBookmarks : grantBookmarks} type="button">
            {bookmarks ? 'Revoke Bookmarks' : 'Grant Bookmarks'}
          </button>
          {refused === 'bookmarks' && <small>Access was denied. Press to try again.</small>}
        </li>
      )}
      <li class="permissions__row">
        <div>
          <strong>Location</strong>
          <p>Lets Weather use your current location.</p>
        </div>
        <span>
          {location === 'granted' ? 'Granted' : location === 'denied' ? 'Blocked' : 'Not granted'}
        </span>
        {location === 'prompt' ? (
          <button onClick={grantLocation} type="button">
            Grant Location
          </button>
        ) : (
          (location === 'granted' || location === 'denied') && (
            <span>Changed in browser site settings</span>
          )
        )}
      </li>
      {firefox && (
        <li class="permissions__row">
          <div>
            <strong>Weather place</strong>
            <p>Lets Weather send your place to its forecast service.</p>
          </div>
          <span>{consent ? 'Granted' : 'Not granted'}</span>
          <button onClick={consent ? revokeConsent : grantConsent} type="button">
            {consent ? 'Revoke Weather place' : 'Grant Weather place'}
          </button>
          {refused === 'locationInfo' && <small>Access was denied. Press to try again.</small>}
        </li>
      )}
    </ul>
  )
}
