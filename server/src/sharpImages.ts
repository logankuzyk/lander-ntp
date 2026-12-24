import { type ImageProcessor, pictureFormat } from './images.js'

const maximumBytes = 25 * 1024 * 1024
const maximumPixels = 60_000_000
const photoSize = { height: 3840, width: 2560 }
const thumbnailWidth = 600
const quality = 82
/** So that no picture keeps the others waiting for good. */
const timeout = { seconds: 60 }

/** The real one. Sharp is loaded only here, so what needs no pictures runs without it. */
export async function createSharpProcessor(): Promise<ImageProcessor> {
  const { default: sharp } = await import('sharp')
  sharp.cache(false)
  sharp.concurrency(1)
  // Of all libvips can read, SVG and PDF among it, only our four formats, and never from a path.
  sharp.block({ operation: ['VipsForeignLoad'] })
  sharp.unblock({
    operation: ['Heif', 'Jpeg', 'Png', 'Webp'].map((name) => `VipsForeignLoad${name}Buffer`),
  })

  return {
    convert: async (picture) => {
      if (picture.length > maximumBytes) return 'too_large'
      const format = pictureFormat(picture)
      if (!format) return 'unsupported_format'
      if (format === 'heic') return 'heic'
      try {
        // Reads the header alone.
        const header = await sharp(picture, { limitInputPixels: false }).metadata()
        if (header.format !== (format === 'avif' ? 'heif' : format)) return 'broken'
        if (header.width * header.height > maximumPixels) return 'too_many_pixels'

        // Sharp leaves out all metadata unless it is told to keep some.
        const photo = await sharp(picture, { limitInputPixels: maximumPixels })
          .timeout(timeout)
          .autoOrient()
          .resize({ ...photoSize, fit: 'inside', withoutEnlargement: true })
          .toColourspace('srgb')
          .webp({ quality })
          .toBuffer({ resolveWithObject: true })
        const thumbnail = await sharp(photo.data)
          .timeout(timeout)
          .resize({ width: thumbnailWidth, withoutEnlargement: true })
          .webp({ quality })
          .toBuffer()
        const { height, width } = photo.info
        return { height, photo: photo.data, thumbnail, width }
      } catch {
        return 'broken'
      }
    },
  }
}
