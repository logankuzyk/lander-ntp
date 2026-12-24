import { describe, expect, it } from 'vitest'

import {
  type ConvertedPhoto,
  FakeImageProcessor,
  type ImageRefusal,
  oneAtATime,
  pictureFormat,
} from './images.js'

const text = (value: string) => new TextEncoder().encode(value)

/** The start of a file of the HEIF family: AVIF and HEIC differ only in the brands it names. */
function heif(major: string, ...compatible: string[]) {
  const brands = [major, '\0\0\0\0', ...compatible].join('')
  return Uint8Array.from([
    0,
    0,
    0,
    8 + brands.length,
    ...text(`ftyp${brands}`),
    ...text('later heic'),
  ])
}

describe('pictureFormat', () => {
  it.each<[string, Uint8Array, string | undefined]>([
    ['JPEG', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), 'jpeg'],
    ['PNG', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'png'],
    ['WebP', text('RIFF1234WEBPVP8 '), 'webp'],
    ['AVIF', heif('avif', 'mif1', 'miaf'), 'avif'],
    ['a moving AVIF', heif('avis', 'msf1'), 'avif'],
    ['AVIF by a compatible brand', heif('mif1', 'miaf', 'avif'), 'avif'],
    ['HEIC', heif('heic', 'mif1'), 'heic'],
    ['HEIC by a compatible brand', heif('mif1', 'heic'), 'heic'],
    ['a HEIC burst', heif('msf1', 'hevc'), 'heic'],
    ['a video', heif('isom', 'mp42'), undefined],
    ['a WAV', text('RIFF1234WAVEfmt '), undefined],
    ['GIF', text('GIF89a'), undefined],
    ['SVG', text('<svg xmlns="http://www.w3.org/2000/svg"/>'), undefined],
    ['PDF', text('%PDF-1.7'), undefined],
    ['nothing', new Uint8Array(), undefined],
    ['the start of a start', Uint8Array.from([0xff, 0xd8]), undefined],
  ])('knows %s by its bytes', (_name, bytes, format) => {
    expect(pictureFormat(bytes)).toBe(format)
  })
})

describe('oneAtATime', () => {
  const picture = (id: number) => Uint8Array.from([id])

  /** A processor whose conversions end when they are told to. */
  function makeSlow() {
    const started: number[] = []
    const ends: ((result: ConvertedPhoto | ImageRefusal) => void)[] = []
    const fails: ((error: Error) => void)[] = []
    const convert = ([id]: Uint8Array) => {
      started.push(id!)
      return new Promise<ConvertedPhoto | ImageRefusal>((resolve, reject) => {
        ends.push(resolve)
        fails.push(reject)
      })
    }
    return { ends, fails, processor: { convert }, started }
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  it('converts one, has two wait in order, and refuses the next', async () => {
    const { ends, processor, started } = makeSlow()
    const queue = oneAtATime(processor, 2)
    const first = queue.convert(picture(1))
    const second = queue.convert(picture(2))
    const third = queue.convert(picture(3))
    expect(await queue.convert(picture(4))).toBe('busy')
    expect(started).toEqual([1])

    ends[0]!('broken')
    expect(await first).toBe('broken')
    await settle()
    expect(started).toEqual([1, 2])
    // There is room again.
    const fifth = queue.convert(picture(5))
    expect(await queue.convert(picture(6))).toBe('busy')
    ends[1]!('heic')
    expect(await second).toBe('heic')
    await settle()
    ends[2]!('broken')
    await third
    await settle()
    expect(started).toEqual([1, 2, 3, 5])
    ends[3]!('broken')
    await fifth
  })

  it('goes on after a failure, which is for its own caller', async () => {
    const { ends, fails, processor } = makeSlow()
    const queue = oneAtATime(processor, 1)
    const first = queue.convert(picture(1))
    const second = queue.convert(picture(2))
    await settle()
    fails[0]!(new Error('no memory'))
    await expect(first).rejects.toThrow('no memory')
    await settle()
    ends[1]!('heic')
    expect(await second).toBe('heic')
  })
})

it('has a fake that answers as it is told', async () => {
  const fake = new FakeImageProcessor()
  expect(await fake.convert(new Uint8Array(3))).toMatchObject({ height: 1600, width: 2560 })
  fake.answer = 'heic'
  expect(await fake.convert(new Uint8Array(3))).toBe('heic')
})
