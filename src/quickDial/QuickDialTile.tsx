import { useState } from 'preact/hooks'

import { readableInk } from '@/backdrop/readableInk'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { siteIconUrl } from '@/quickDial/siteIconUrl'
import { tidyUrl } from '@/quickDial/tidyUrl'

export type QuickDialTileProps = {
  colour?: string
  iconUrl?: (host: string) => string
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
  const siteSrc = host && showIcon ? iconUrl(host) : ''
  const [failedSiteSrc, setFailedSiteSrc] = useState<string | null>(null)
  const [failedUploadedSrc, setFailedUploadedSrc] = useState<string | null>(null)
  const usingUploaded = Boolean(uploadedIcon && failedUploadedSrc !== uploadedIcon)
  const src = usingUploaded ? (uploadedIcon ?? '') : siteSrc
  const failed = !usingUploaded && failedSiteSrc === siteSrc
  const failImage = (imageSrc: string) => {
    if (imageSrc === uploadedIcon) setFailedUploadedSrc(imageSrc)
    else setFailedSiteSrc(imageSrc)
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
          {host && !failed ? (
            <img
              alt=""
              onError={() => failImage(src)}
              ref={(image) => {
                if (image?.complete && image.naturalWidth === 0) failImage(src)
              }}
              referrerPolicy="no-referrer"
              src={src}
            />
          ) : (
            <span aria-hidden="true">{host.charAt(0).toUpperCase()}</span>
          )}
        </span>
      )}
      <span class="quick-dial__label">{text}</span>
    </a>
  )
}
