import type { ShownPhoto } from '../schema'
import type { OwnPhoto } from './storage'

/** An own photo as the page shows any other, with the file at `url`. An upload has no details. */
export const toPhoto = ({ focus, height, id, width }: OwnPhoto, url: string): ShownPhoto => ({
  alt: null,
  exif: {},
  focalX: focus.x,
  focalY: focus.y,
  height,
  id,
  location: null,
  own: true,
  pageUrl: null,
  printUrl: null,
  sizes: [{ url, width }],
  tags: [],
  width,
})
