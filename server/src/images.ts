/** Why a picture was not taken. */
export type ImageRefusal =
  'broken' | 'busy' | 'heic' | 'too_heavy' | 'too_large' | 'too_many_pixels' | 'unsupported_format'

/** Both files are WebP. The width and height are the photo's. */
export type ConvertedPhoto = {
  height: number
  photo: Uint8Array
  thumbnail: Uint8Array
  width: number
}

/** Makes the two files we keep out of a picture that someone sent. */
export type ImageProcessor = {
  convert: (picture: Uint8Array) => Promise<ConvertedPhoto | ImageRefusal>
}

type PictureFormat = 'avif' | 'heic' | 'jpeg' | 'png' | 'webp'

export const maximumPictureBytes = 25 * 1024 * 1024
const heicBrands = ['heic', 'heim', 'heis', 'heix', 'hevc', 'hevm', 'hevs', 'hevx']
const avifBrands = ['avif', 'avis']
/** Each picture that waits is in memory, at up to 25 MB. */
const defaultWaiting = 2

/** What the bytes say it is. What a client says of a picture is never asked. */
export function pictureFormat(picture: Uint8Array): PictureFormat | undefined {
  const text = (from: number, to: number) =>
    Buffer.from(picture.subarray(from, to)).toString('latin1')
  if (text(0, 3) === '\xff\xd8\xff') return 'jpeg'
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
  if (text(4, 8) !== 'ftyp') return undefined
  // The main brand, a version, and then the brands it is compatible with.
  const end = Math.min(Buffer.from(picture.subarray(0, 4)).readUInt32BE(), 256)
  const brands = [text(8, 12), ...(text(16, end).match(/.{4}/gs) ?? [])]
  // One may name both families, and then the first says which it is.
  const brand = brands.find((name) => avifBrands.includes(name) || heicBrands.includes(name))
  if (!brand) return undefined
  return avifBrands.includes(brand) ? 'avif' : 'heic'
}

/** What needs no decoder to refuse. */
export function refusalByBytes(picture: Uint8Array): ImageRefusal | undefined {
  if (picture.length > maximumPictureBytes) return 'too_large'
  const format = pictureFormat(picture)
  if (!format) return 'unsupported_format'
  return format === 'heic' ? 'heic' : undefined
}

/** One conversion at a time, as each may take most of the memory there is, and few that wait. */
export function oneAtATime(
  processor: ImageProcessor,
  maximumWaiting = defaultWaiting,
): ImageProcessor {
  let last: Promise<unknown> = Promise.resolve()
  let count = 0
  return {
    convert: async (picture) => {
      if (count > maximumWaiting) return 'busy'
      count += 1
      const turn = last.then(() => processor.convert(picture))
      last = turn.catch(() => undefined)
      try {
        return await turn
      } finally {
        count -= 1
      }
    },
  }
}

/** Converts nothing, and answers as it is told. */
export class FakeImageProcessor implements ImageProcessor {
  answer: ConvertedPhoto | ImageRefusal = {
    height: 1600,
    photo: new Uint8Array(900),
    thumbnail: new Uint8Array(100),
    width: 2560,
  }

  convert(_picture: Uint8Array): Promise<ConvertedPhoto | ImageRefusal> {
    return Promise.resolve(this.answer)
  }
}
