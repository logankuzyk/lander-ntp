import type { Device } from './account'

/** The browsers an account is signed in on, each with a way to sign it out. */
export function DeviceList({
  devices,
  hideCurrent = false,
  onSignOut,
}: {
  devices: Device[]
  hideCurrent?: boolean
  onSignOut: (id: string) => void
}) {
  return (
    <ul class="account-devices">
      {devices
        .filter((device) => !(hideCurrent && device.current))
        .map((device) => (
          <li key={device.id}>
            <span>
              {device.browser} on {device.os}, {timeAgo(Date.parse(device.lastUsedAt))}
            </span>
            {device.current && <span>This device</span>}
            <button class="settings__link" onClick={() => onSignOut(device.id)} type="button">
              Sign out
            </button>
          </li>
        ))}
    </ul>
  )
}

export function timeAgo(at: number): string {
  const elapsedDays = Math.max(0, Math.floor((Date.now() - at) / 86_400_000))
  if (elapsedDays < 1) return 'today'
  if (elapsedDays < 7) return `${elapsedDays} ${elapsedDays === 1 ? 'day' : 'days'} ago`
  const weeks = Math.floor(elapsedDays / 7)
  if (weeks < 5) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`
  const months = Math.floor(elapsedDays / 30)
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`
  const years = Math.floor(elapsedDays / 365)
  return `${years} ${years === 1 ? 'year' : 'years'} ago`
}
