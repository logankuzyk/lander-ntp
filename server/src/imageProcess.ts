import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as v from 'valibot'

import { errorKind } from './errors.js'
import { type ConvertedPhoto, type ImageRefusal, pictureFormat, refusalByBytes } from './images.js'

/** With the most memory that its process had. */
export type ProcessedPhoto = ConvertedPhoto & { maximumMemoryMb: number }

type Options = {
  /** Kills the process that runs, and has no other started. */
  signal?: AbortSignal
  /** For all of it, from the start of the process to its end. */
  timeoutMs?: number
  workerPath?: string
}

/** Far more than two files of our sizes can have. */
const maximumAnswerBytes = 32 * 1024 * 1024

const count = v.pipe(v.number(), v.integer(), v.minValue(1))
const headerSchema = v.union([
  v.strictObject({ refusal: v.picklist(['broken', 'too_many_pixels']) }),
  v.strictObject({
    height: count,
    maximumMemoryMb: count,
    photoBytes: count,
    thumbnailBytes: count,
    width: count,
  }),
])

/** Its length in four bytes, and then the part itself. */
export function framed(part: Uint8Array): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(part.length)
  return Buffer.concat([length, part])
}

/** The part that `framed` made, once all of it is there, and what comes after it. */
export function unframed(bytes: Buffer): { part: Buffer; rest: Buffer } | undefined {
  if (bytes.length < 4) return undefined
  const end = 4 + bytes.readUInt32BE()
  return bytes.length < end
    ? undefined
    : { part: bytes.subarray(4, end), rest: bytes.subarray(end) }
}

/** What the process writes: a header in JSON, then both files. */
export function encodeAnswer(result: ImageRefusal | ProcessedPhoto): Buffer {
  if (typeof result === 'string') return framed(Buffer.from(JSON.stringify({ refusal: result })))
  const { photo, thumbnail, ...rest } = result
  const header = { ...rest, photoBytes: photo.length, thumbnailBytes: thumbnail.length }
  return Buffer.concat([framed(Buffer.from(JSON.stringify(header))), photo, thumbnail])
}

/** Undefined for anything that is not whole and as it should be. */
function decodeAnswer(bytes: Buffer): ImageRefusal | ProcessedPhoto | undefined {
  const frame = unframed(bytes)
  if (!frame) return undefined
  let json: unknown
  try {
    json = JSON.parse(frame.part.toString())
  } catch {
    return undefined
  }
  const header = v.safeParse(headerSchema, json)
  if (!header.success) return undefined
  if ('refusal' in header.output) return header.output.refusal
  const { photoBytes, thumbnailBytes, ...rest } = header.output
  if (frame.rest.length !== photoBytes + thumbnailBytes) return undefined
  const photo = frame.rest.subarray(0, photoBytes)
  const thumbnail = frame.rest.subarray(photoBytes)
  if (![photo, thumbnail].every((file) => pictureFormat(file) === 'webp')) return undefined
  return { ...rest, photo, thumbnail }
}

/**
 * Converts each picture in a process of its own. A picture that takes too much memory, or crashes the
 * decoder, then ends that process and not the server, and its memory is given back.
 */
export function createProcessProcessor({
  signal,
  timeoutMs = 60_000,
  // Beside this file once it is built.
  workerPath = fileURLToPath(new URL('./photoWorker.js', import.meta.url)),
}: Options = {}): { convert: (picture: Uint8Array) => Promise<ImageRefusal | ProcessedPhoto> } {
  return {
    convert: async (picture) => {
      const refusal = refusalByBytes(picture)
      if (refusal) return refusal
      // The server is stopping: the person may try again at the next one.
      if (signal?.aborted) return 'busy'
      const { answer, ended } = await run(picture, workerPath, timeoutMs, signal)
      if (signal?.aborted) return 'busy'
      if (answer) return answer
      console.error(
        JSON.stringify({
          ended,
          level: 'error',
          message: 'A conversion process gave no answer',
          source: 'photos',
        }),
      )
      return 'too_heavy'
    },
  }
}

/** Done once the process is gone. `ended` is how, for the log. */
function run(
  picture: Uint8Array,
  workerPath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ answer?: ImageRefusal | ProcessedPhoto; ended: string }> {
  return new Promise((resolve) => {
    // Neither our environment, which has every secret, nor what it says: that may be of the picture.
    const child = spawn(process.execPath, [workerPath], {
      env: {},
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let failure: string | undefined
    const kill = (reason: string) => {
      failure ??= reason
      child.kill('SIGKILL')
    }
    const stop = () => kill('stopped')
    const timer = setTimeout(() => kill('timed_out'), timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })

    const chunks: Buffer[] = []
    let length = 0
    child.stdout.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length > maximumAnswerBytes) kill('answer_too_long')
      else chunks.push(chunk)
    })
    child.on('error', (error) => {
      failure ??= errorKind(error)
    })
    child.on('close', (code, killedBy) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      const ended = failure ?? killedBy ?? `exit_${code}`
      if (ended !== 'exit_0') return resolve({ ended })
      const answer = decodeAnswer(Buffer.concat(chunks))
      resolve(answer ? { answer, ended } : { ended: 'bad_answer' })
    })
    // It is gone before it has read all: `close` says how.
    child.stdin.on('error', () => undefined)
    // Never ended, as its end is how the process hears that the server is gone.
    child.stdin.write(framed(picture))
  })
}
