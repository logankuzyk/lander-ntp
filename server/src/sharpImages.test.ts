import { crc32 } from 'node:zlib'
import sharp, { type Sharp } from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'

import type { ConvertedPhoto, ImageProcessor } from './images.js'
import { createSharpProcessor, megapixelLimits } from './sharpImages.js'

const red = { b: 0, g: 0, r: 255 }
const secrets = ['Exif', 'GPS', 'SecretCam', 'secret-xmp', 'ICCP', 'XMP ', 'EXIF']
let images: ImageProcessor

beforeAll(async () => {
  images = await createSharpProcessor()
})

const plain = (width: number, height: number) =>
  sharp({ create: { background: red, channels: 3, height, width } })

async function convert(picture: Uint8Array): Promise<ConvertedPhoto> {
  const result = await images.convert(picture)
  if (typeof result === 'string') throw new Error(`Refused as ${result}`)
  return result
}

/** The colour at a place, given in parts of the width and height. */
async function colourAt(picture: Uint8Array, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(picture)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const at = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels
  return [...data.subarray(at, at + 3)]
}
const isRed = ([r, g, b]: number[]) => r! > 200 && g! < 60 && b! < 60
const isBlue = ([r, g, b]: number[]) => r! < 60 && g! < 60 && b! > 200

/** The names of a WebP file's chunks. */
function chunks(webp: Uint8Array): string[] {
  const view = Buffer.from(webp)
  const names: string[] = []
  for (let at = 12; at < view.length;) {
    names.push(view.toString('latin1', at, at + 4))
    const size = view.readUInt32LE(at + 4)
    at += 8 + size + (size % 2)
  }
  return names
}

const formats: [string, (picture: Sharp) => Sharp][] = [
  ['JPEG', (picture) => picture.jpeg()],
  ['PNG', (picture) => picture.png()],
  ['WebP', (picture) => picture.webp()],
  ['AVIF', (picture) => picture.avif({ effort: 0 })],
]

describe.each(formats)('a %s', (_name, encode) => {
  it('becomes a WebP 2560 wide, and a thumbnail 600 wide', async () => {
    const result = await convert(await encode(plain(3000, 1500)).toBuffer())
    expect(result).toMatchObject({ height: 1280, width: 2560 })
    expect(await sharp(result.photo).metadata()).toMatchObject({
      format: 'webp',
      height: 1280,
      space: 'srgb',
      width: 2560,
    })
    expect(await sharp(result.thumbnail).metadata()).toMatchObject({
      format: 'webp',
      height: 300,
      width: 600,
    })
    expect(isRed(await colourAt(result.photo, 0.5, 0.5))).toBe(true)
  })

  it('is turned upright, and nothing it said of itself is left in either file', async () => {
    const halves = plain(400, 200).composite([
      {
        input: { create: { background: '#0000ff', channels: 3, height: 200, width: 200 } },
        left: 200,
        top: 0,
      },
    ])
    const picture = await encode(halves)
      // An AVIF has the turn in a box of its own, which sharp writes from this.
      .withMetadata({ orientation: 6 })
      .withExifMerge({
        IFD0: { Make: 'SecretCam' },
        IFD3: { GPSLatitude: '48/1 25/1 0/1', GPSLatitudeRef: 'N' },
      })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">secret-xmp</x:xmpmeta>')
      .toBuffer()
    const before = await sharp(picture).metadata()
    expect(before.autoOrient).toEqual({ height: 400, width: 200 })
    expect(before.exif?.toString('latin1')).toContain('SecretCam')
    // The tag of where the GPS data is.
    expect(before.exif?.includes(Buffer.from([0x25, 0x88]))).toBe(true)
    expect(before.xmp?.toString()).toContain('secret-xmp')

    const result = await convert(picture)
    expect(result).toMatchObject({ height: 400, width: 200 })
    for (const file of [result.photo, result.thumbnail]) {
      expect(isRed(await colourAt(file, 0.5, 0.2))).toBe(true)
      expect(isBlue(await colourAt(file, 0.5, 0.8))).toBe(true)
      const { exif, icc, iptc, orientation, xmp } = await sharp(file).metadata()
      expect({ exif, icc, iptc, orientation, xmp }).toEqual({})
      for (const name of chunks(file)) expect(['ALPH', 'VP8 ', 'VP8L', 'VP8X']).toContain(name)
      for (const secret of secrets) {
        expect(Buffer.from(file).includes(secret), secret).toBe(false)
      }
    }
  })

  it('is refused when its end or its middle is missing', async () => {
    const noise = sharp({
      create: {
        background: red,
        channels: 3,
        height: 300,
        noise: { mean: 128, sigma: 60, type: 'gaussian' },
        width: 300,
      },
    })
    const picture = await encode(noise).toBuffer()
    expect(await images.convert(picture.subarray(0, picture.length / 2))).toBe('broken')
    expect(await images.convert(picture.subarray(0, 40))).toBe('broken')
  })
})

describe('the size', () => {
  it('is never enlarged', async () => {
    const result = await convert(await plain(320, 200).png().toBuffer())
    expect(result).toMatchObject({ height: 200, width: 320 })
    expect(await sharp(result.thumbnail).metadata()).toMatchObject({ height: 200, width: 320 })
  })

  it('is at most 3840 tall', async () => {
    const result = await convert(await plain(1500, 6000).png().toBuffer())
    expect(result).toMatchObject({ height: 3840, width: 960 })
    expect(await sharp(result.thumbnail).metadata()).toMatchObject({ height: 2400, width: 600 })
  })

  it('is counted after the picture is turned', async () => {
    const turned = plain(3000, 1000).withMetadata({ orientation: 8 })
    expect(await convert(await turned.jpeg().toBuffer())).toMatchObject({
      height: 3000,
      width: 1000,
    })
  })

  it('may be 60 megapixels, and not one more', async () => {
    expect(await convert(await plain(10_000, 6000).jpeg().toBuffer())).toMatchObject({
      width: 2560,
    })
    expect(await images.convert(await plain(10_000, 6001).jpeg().toBuffer())).toBe(
      'too_many_pixels',
    )
  }, 30_000)

  it('may be 24 megapixels as an AVIF, and not one more', async () => {
    // The owner's limits: an AVIF takes far more memory than the others.
    expect(megapixelLimits).toEqual({
      avif: 24,
      jpeg: 60,
      png: 60,
      progressiveJpeg: 60,
      webp: 60,
    })
    const avif = (width: number, height: number) =>
      plain(width, height).avif({ effort: 0 }).toBuffer()
    expect(await convert(await avif(6000, 4000))).toMatchObject({ width: 2560 })
    expect(await images.convert(await avif(6000, 4002))).toBe('too_many_pixels')
  }, 30_000)

  it('has a limit of its own for each format, and for a progressive JPEG', async () => {
    const picture = plain(1000, 1000)
    const kinds = {
      avif: picture.clone().avif({ effort: 0 }),
      jpeg: picture.clone().jpeg(),
      png: picture.clone().png(),
      progressiveJpeg: picture.clone().jpeg({ progressive: true }),
      webp: picture.clone().webp(),
    }
    expect(Object.keys(kinds)).toEqual(Object.keys(megapixelLimits))
    for (const kind of Object.keys(kinds)) {
      const strict = await createSharpProcessor({ ...megapixelLimits, [kind]: 0.99 })
      for (const [other, its] of Object.entries(kinds)) {
        const result = await strict.convert(await its.toBuffer())
        if (other === kind) expect(result).toBe('too_many_pixels')
        else expect(result).toMatchObject({ width: 1000 })
      }
    }
  })

  it('is refused by the header alone, whatever is behind it', async () => {
    const png = await plain(100, 100).png().toBuffer()
    png.writeUInt32BE(50_000, 16)
    png.writeUInt32BE(50_000, 20)
    // The checksum of the header, over its name and what it holds.
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29)
    expect(await images.convert(png)).toBe('too_many_pixels')

    const jpeg = await plain(100, 100).jpeg().toBuffer()
    const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]))
    jpeg.writeUInt16BE(60_000, frame + 5)
    jpeg.writeUInt16BE(60_000, frame + 7)
    expect(await images.convert(jpeg)).toBe('too_many_pixels')
  })
})

it('takes the first frame of a moving picture', async () => {
  const frames = await sharp(
    Buffer.concat([
      Buffer.alloc(100 * 100 * 3, Buffer.from([255, 0, 0])),
      Buffer.alloc(100 * 100 * 3, Buffer.from([0, 0, 255])),
    ]),
    { raw: { channels: 3, height: 200, pageHeight: 100, width: 100 } },
  )
    .webp({ delay: [100, 100], loop: 0 })
    .toBuffer()
  expect((await sharp(frames).metadata()).pages).toBe(2)
  const result = await convert(frames)
  expect(result).toMatchObject({ height: 100, width: 100 })
  expect((await sharp(result.photo).metadata()).pages).toBeUndefined()
  expect(isRed(await colourAt(result.photo, 0.5, 0.5))).toBe(true)
})

it('converts the colours to sRGB before it drops the profile', async () => {
  const picture = await plain(100, 100).withIccProfile('p3').png().toBuffer()
  const { data } = await sharp(picture).keepIccProfile().raw().toBuffer({ resolveWithObject: true })
  // Red is another number in P3, so this shows that the picture is as meant.
  expect(data[1]).toBeGreaterThan(30)
  const [r, g, b] = await colourAt((await convert(picture)).photo, 0.5, 0.5)
  expect(r).toBeGreaterThan(245)
  expect(g).toBeLessThan(15)
  expect(b).toBeLessThan(15)
})

describe('what is not a picture we take', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect/></svg>'

  it('is refused by its bytes', async () => {
    for (const encode of ['gif', 'tiff'] as const) {
      const picture = await plain(10, 10)[encode]().toBuffer()
      expect(await images.convert(picture)).toBe('unsupported_format')
    }
    expect(await images.convert(Buffer.from(svg))).toBe('unsupported_format')
    expect(await images.convert(Buffer.from('%PDF-1.7\n'))).toBe('unsupported_format')
    expect(await images.convert(new Uint8Array())).toBe('unsupported_format')
  })

  it('has a reason of its own when it is HEIC', async () => {
    const heic = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')
    expect(await images.convert(heic)).toBe('heic')
  })

  it('is broken when it only starts like one', async () => {
    const starts = [
      '\xff\xd8\xff',
      '\x89PNG\r\n\x1a\n',
      'RIFF\x40\0\0\0WEBP',
      '\0\0\0\x14ftypavif\0\0\0\0avif',
    ]
    for (const start of starts) {
      expect(await images.convert(Buffer.from(start + svg, 'latin1'))).toBe('broken')
    }
  })

  it('has no decoder to reach, even past the check', async () => {
    const others = [
      Buffer.from(svg),
      await plain(10, 10).gif().toBuffer(),
      await plain(10, 10).tiff().toBuffer(),
    ]
    for (const other of others) await expect(sharp(other).metadata()).rejects.toThrow()
    // Nor does a name of a file reach one.
    await expect(sharp('../.storybook/public/story-photos/beach.webp').metadata()).rejects.toThrow()
  })

  it('is too large over 25 MB, before anything looks at it', async () => {
    const jpeg = Buffer.alloc(25 * 1024 * 1024 + 1)
    jpeg.set([0xff, 0xd8, 0xff])
    expect(await images.convert(jpeg)).toBe('too_large')
    expect(await images.convert(jpeg.subarray(0, -1))).toBe('broken')
  })
})

it('has one thread and no cache', () => {
  expect(sharp.concurrency()).toBe(1)
  const { files, items, memory } = sharp.cache()
  expect([files.max, items.max, memory.max]).toEqual([0, 0, 0])
})
