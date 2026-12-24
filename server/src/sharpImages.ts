import { type ImageProcessor, pictureFormat, refusalByBytes } from './images.js'

/** Each format takes another amount of memory for a pixel, and a progressive JPEG far more. */
export const megapixelLimits = { avif: 24, jpeg: 60, png: 60, progressiveJpeg: 60, webp: 60 }

const photoSize = { height: 3840, width: 2560 }
const thumbnailWidth = 600
const quality = 82
/** The real one. Only the process that converts one picture loads sharp. */
export async function createSharpProcessor(limits = megapixelLimits): Promise<ImageProcessor> {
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
      const refusal = refusalByBytes(picture)
      if (refusal) return refusal
      const format = pictureFormat(picture)
      try {
        // Reads the header alone.
        const header = await sharp(picture, { limitInputPixels: false }).metadata()
        if (header.format !== (format === 'avif' ? 'heif' : format)) return 'broken'
        const kind = format === 'jpeg' && header.isProgressive ? 'progressiveJpeg' : format
        const maximumPixels = limits[kind as keyof typeof limits] * 1_000_000
        if (header.width * header.height > maximumPixels) return 'too_many_pixels'

        // Sharp leaves out all metadata unless it is told to keep some.
        const photo = await sharp(picture, { limitInputPixels: maximumPixels })
          .autoOrient()
          .resize({ ...photoSize, fit: 'inside', withoutEnlargement: true })
          .toColourspace('srgb')
          .webp({ quality })
          .toBuffer({ resolveWithObject: true })
        const thumbnail = await sharp(photo.data)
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
