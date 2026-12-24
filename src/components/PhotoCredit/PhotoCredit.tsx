import { Fragment } from 'preact'

import type { ShownPhoto } from '@/photos/schema'

type PhotoCreditProps = {
  photo: ShownPhoto
}

/**
 * Bottom-left: location · Buy a print (when available). The link through to the photo's page
 * on logankuzyk.com lives in the photo details panel, not here. An own photo has no credit.
 */
export function PhotoCredit({ photo }: PhotoCreditProps) {
  if (photo.own) return null
  const items = [
    photo.location && <span key="location">{photo.location}</span>,
    photo.printUrl && (
      <a href={photo.printUrl} key="print">
        Buy a print
      </a>
    ),
  ].filter(Boolean)

  if (items.length === 0) return null

  return (
    <p class="credit">
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden="true">·</span>}
          {item}
        </Fragment>
      ))}
    </p>
  )
}
