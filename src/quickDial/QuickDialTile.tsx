import { readableInk } from '@/backdrop/readableInk'
import { useEditMode } from '@/components/EditMode/useEditMode'
import { siteIconUrl } from '@/quickDial/siteIconUrl'
import { tidyUrl } from '@/quickDial/tidyUrl'
import { useFirstImage } from '@/quickDial/useFirstImage'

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
  const { failed, image, src } = useFirstImage(sources)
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
            <img alt="" key={src} {...image} referrerPolicy="no-referrer" />
          ) : (
            !isIconLoading && <span aria-hidden="true">{host.charAt(0).toUpperCase()}</span>
          )}
        </span>
      )}
      <span class="quick-dial__label">{text}</span>
    </a>
  )
}
