import { useState } from 'preact/hooks'

import { readableInk } from '@/backdrop/readableInk'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { siteIconUrl } from '@/quickDial/siteIconUrl'
import { tidyUrl } from '@/quickDial/tidyUrl'

export type QuickDialTileProps = {
  colour?: string
  iconUrl?: (host: string) => string
  /** An uploaded icon is on its way from storage: nothing is drawn, or asked of the site, for it. */
  isIconLoading?: boolean
  label: string
  newTab: boolean
  rel?: string
  showIcon?: boolean
  title?: string
  uploadedIcon?: string | null
  url: string
}

export function QuickDialTile({
  colour = '#ffffff',
  iconUrl = siteIconUrl,
  isIconLoading = false,
  label,
  newTab,
  rel = 'noreferrer',
  showIcon = true,
  title,
  uploadedIcon,
  url,
}: QuickDialTileProps) {
  const { editing } = useEditMode()
  const tidy = tidyUrl(url)
  const host = tidy ? new URL(tidy).hostname : ''
  // The icon that was uploaded, else the site's own, else a letter.
  const sources = showIcon && !isIconLoading ? [uploadedIcon, host && iconUrl(host)] : []
  // Failure is remembered per address, so a new site gets a fresh try with no effect to reset it.
  const [failedSrcs, setFailedSrcs] = useState<readonly string[]>([])
  const src = sources.find((source) => source && !failedSrcs.includes(source))
  const failed = sources.some(Boolean) && !src
  const fail = () => {
    if (src) setFailedSrcs((was) => (was.includes(src) ? was : [...was, src]))
  }
  const text = label.trim() || host
  const stopInEdit = (event: Event) => {
    if (editing) event.preventDefault()
  }
  return (
    <a
      aria-label={text}
      class={`quick-dial${failed ? ' quick-dial--failed' : ''}`}
      href={tidy ?? undefined}
      onClick={stopInEdit}
      onKeyDown={(event) => {
        if (editing && event.key === 'Enter') event.preventDefault()
      }}
      rel={newTab ? rel : undefined}
      target={newTab ? '_blank' : undefined}
      title={title}
    >
      {showIcon && (
        <span
          class="quick-dial__icon"
          style={failed ? { backgroundColor: colour, color: readableInk(colour) } : undefined}
        >
          {src ? (
            <img
              alt=""
              // Its own element for each address, or the second would keep the first's failure.
              key={src}
              onError={fail}
              ref={(image) => {
                // An image that failed before this ran never fires `error` again.
                if (image?.complete && image.naturalWidth === 0) fail()
              }}
              referrerPolicy="no-referrer"
              src={src}
            />
          ) : (
            !isIconLoading && <span aria-hidden="true">{host.charAt(0).toUpperCase()}</span>
          )}
        </span>
      )}
      <span class="quick-dial__label">{text}</span>
    </a>
  )
}
