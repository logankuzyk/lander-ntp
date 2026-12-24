import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createProcessProcessor, framed } from './imageProcess.js'
import { oneAtATime } from './images.js'

const serverDirectory = resolve(import.meta.dirname, '..')
/** Only started like a JPEG, which is all that is looked at before a process is started. */
const picture = Buffer.from('\xff\xd8\xff and no more', 'latin1')
const webp = 'RIFF1234WEBP'
let directory: string
let workerPath: string
let jpeg: Buffer
let logged: string[]
let workers = 0

/** A stand-in for the real process: a script that does as the test needs. */
function script(source: string): string {
  const path = join(directory, `worker-${(workers += 1)}.js`)
  writeFileSync(path, source)
  return path
}

/** One that answers with this header and what comes after it, once it has the picture. */
const answering = (header: unknown, files = '', after = 'process.exit(0)') =>
  script(`
    const header = Buffer.from(${JSON.stringify(
      typeof header === 'string' ? header : JSON.stringify(header),
    )})
    const length = Buffer.alloc(4)
    length.writeUInt32BE(header.length)
    process.stdin.once('data', () => {
      process.stdout.write(Buffer.concat([length, header, Buffer.from(${JSON.stringify(files)})]), () => {
        ${after}
      })
    })
  `)

const header = {
  height: 1,
  maximumMemoryMb: 1,
  photoBytes: webp.length,
  thumbnailBytes: webp.length,
  width: 1,
}

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** The id of the process that a script wrote down when it started. */
async function pidIn(path: string): Promise<number> {
  await vi.waitFor(() => expect(existsSync(path) && readFileSync(path, 'utf8')).toMatch(/^\d+$/), {
    timeout: 5000,
  })
  return Number(readFileSync(path, 'utf8'))
}

beforeAll(async () => {
  // Inside the package, so that the bundle finds sharp, and where git does not look.
  mkdirSync(join(serverDirectory, 'dist'), { recursive: true })
  directory = mkdtempSync(join(serverDirectory, 'dist', 'test-'))
  execFileSync(process.execPath, ['build.mjs', directory], { cwd: serverDirectory })
  workerPath = join(directory, 'photoWorker.js')
  jpeg = await sharp({ create: { background: 'red', channels: 3, height: 200, width: 300 } })
    .jpeg()
    .toBuffer()
})

afterAll(() => rmSync(directory, { force: true, recursive: true }))

beforeEach(() => {
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...words) => {
    logged.push(words.map(String).join(' '))
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the real process', () => {
  it('converts a picture, and says what memory it took', async () => {
    const result = await createProcessProcessor({ workerPath }).convert(jpeg)
    if (typeof result === 'string') throw new Error(`Refused as ${result}`)
    expect(result).toMatchObject({ height: 200, maximumMemoryMb: expect.any(Number), width: 300 })
    for (const file of [result.photo, result.thumbnail]) {
      expect(await sharp(file).metadata()).toMatchObject({ format: 'webp', width: 300 })
    }
    expect(logged).toEqual([])
  })

  it('passes on what it refuses', async () => {
    const images = createProcessProcessor({ workerPath })
    expect(await images.convert(picture)).toBe('broken')
    const wide = Buffer.from(jpeg)
    const frame = wide.indexOf(Buffer.from([0xff, 0xc0]))
    wide.writeUInt16BE(60_000, frame + 5)
    wide.writeUInt16BE(60_000, frame + 7)
    expect(await images.convert(wide)).toBe('too_many_pixels')
    expect(logged).toEqual([])
  })

  it('takes a picture that comes in many pieces', async () => {
    const child = spawn(process.execPath, [workerPath], { env: {} })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    const input = framed(jpeg)
    for (const [from, to] of [
      [0, 2],
      [2, 50],
      [50, input.length],
    ]) {
      child.stdin.write(input.subarray(from, to))
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    expect(await once(child, 'close')).toEqual([0, null])
    expect(Buffer.concat(chunks).toString('latin1')).toContain('"width":300')
  })

  it.each(['before it has the picture', 'while it converts'])(
    'ends when the server is gone, %s',
    async (when) => {
      const noise = { mean: 128, sigma: 60, type: 'gaussian' as const }
      const slow = await sharp({
        create: { background: 'red', channels: 3, height: 1500, noise, width: 1500 },
      })
        .png()
        .toBuffer()
      const input = framed(slow)
      const child = spawn(process.execPath, [workerPath], { env: {} })
      // A pipe closes in this way when the process at its other end is killed.
      child.stdin.end(when === 'while it converts' ? input : input.subarray(0, 100))
      expect(await once(child, 'close')).toEqual([null, 'SIGKILL'])
    },
  )

  it('is found by the built programs, beside them', () => {
    const { status, stdout } = spawnSync(process.execPath, [join(directory, 'photoCheck.js')], {
      encoding: 'utf8',
      input: jpeg,
    })
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toMatchObject({ height: 200, width: 300 })
    // The server has the same way to it, and loads no sharp of its own.
    const server = readFileSync(join(directory, 'main.js'), 'utf8')
    expect(server).toContain('new URL("./photoWorker.js", import.meta.url)')
    expect(server).not.toMatch(/(import|from)\W+sharp\b/)
  })
})

it('starts no process for what its bytes refuse', async () => {
  const marker = join(directory, 'started')
  const images = createProcessProcessor({
    workerPath: script(
      `process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`,
    ),
  })
  expect(await images.convert(Buffer.from('GIF89a'))).toBe('unsupported_format')
  expect(await images.convert(Buffer.alloc(25 * 1024 * 1024 + 1))).toBe('too_large')
  expect(existsSync(marker)).toBe(false)
})

describe('a process that gives no answer', () => {
  it.each<[string, () => string, string]>([
    [
      'is killed',
      () => script("process.stdin.once('data', () => process.kill(process.pid, 'SIGKILL'))"),
      'SIGKILL',
    ],
    [
      'is killed once it has answered',
      () => answering(header, webp + webp, "process.kill(process.pid, 'SIGKILL')"),
      'SIGKILL',
    ],
    ['fails', () => script('throw new Error("a secret of the picture")'), 'exit_1'],
    [
      'fails, though it answered',
      () => answering({ refusal: 'broken' }, '', 'process.exit(3)'),
      'exit_3',
    ],
    [
      'ends in silence',
      () => script("process.stdin.once('data', () => process.exit(0))"),
      'bad_answer',
    ],
    ['is not there', () => join(directory, 'none.js'), 'exit_1'],
    ['answers with no JSON', () => answering('{'), 'bad_answer'],
    ['answers with another shape', () => answering({ ...header, width: '1' }), 'bad_answer'],
    ['refuses in words we do not know', () => answering({ refusal: 'a secret' }), 'bad_answer'],
    ['gives too little', () => answering(header, webp), 'bad_answer'],
    ['gives too much', () => answering(header, `${webp}${webp}!`), 'bad_answer'],
    [
      'gives files that are no WebP',
      () => answering(header, webp + 'x'.repeat(webp.length)),
      'bad_answer',
    ],
    [
      'never stops talking',
      () =>
        script(`
          const chunk = Buffer.alloc(1024 * 1024)
          const talk = () => process.stdout.write(chunk, talk)
          talk()
        `),
      'answer_too_long',
    ],
  ])('is too heavy when it %s, and only how it ended is logged', async (_name, make, ended) => {
    expect(await createProcessProcessor({ workerPath: make() }).convert(picture)).toBe('too_heavy')
    expect(logged.map((line) => JSON.parse(line) as unknown)).toEqual([
      { ended, level: 'error', message: 'A conversion process gave no answer', source: 'photos' },
    ])
  })

  it('is too heavy when it is slow, and is killed', async () => {
    const pidPath = join(directory, 'slow')
    const images = createProcessProcessor({
      timeoutMs: 500,
      workerPath: script(`
        process.on('SIGTERM', () => undefined)
        process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(pidPath)}, String(process.pid))
        setInterval(() => undefined, 1000)
      `),
    })
    expect(await images.convert(picture)).toBe('too_heavy')
    expect(logged.join()).toContain('"ended":"timed_out"')
    expect(isRunning(await pidIn(pidPath))).toBe(false)
  })

  it('is too heavy when it ends before it has read a large picture', async () => {
    const large = Buffer.alloc(20 * 1024 * 1024)
    large.set(picture)
    const images = createProcessProcessor({ workerPath: script('process.exit(0)') })
    expect(await images.convert(large)).toBe('too_heavy')
    expect(logged.join()).toContain('"ended":"bad_answer"')
  })

  it('is too heavy when no process can be started', async () => {
    vi.spyOn(process, 'execPath', 'get').mockReturnValue(join(directory, 'no-node'))
    expect(await createProcessProcessor({ workerPath }).convert(picture)).toBe('too_heavy')
    expect(logged.join()).toContain('"ended":"Error ENOENT"')
  })

  it('does not stop the next picture, which already waits', async () => {
    const marker = join(directory, 'was-killed')
    // Dies at the first picture, and is the real one after that.
    const images = oneAtATime(
      createProcessProcessor({
        workerPath: script(`
          import { existsSync, writeFileSync } from 'node:fs'
          if (existsSync(${JSON.stringify(marker)})) await import('./photoWorker.js')
          else {
            writeFileSync(${JSON.stringify(marker)}, '')
            process.kill(process.pid, 'SIGKILL')
          }
        `),
      }),
    )
    const [first, second] = await Promise.all([images.convert(jpeg), images.convert(jpeg)])
    expect(first).toBe('too_heavy')
    expect(second).toMatchObject({ width: 300 })
  })
})

it('kills the process at a shutdown, asks to try again, and starts no other', async () => {
  const pidPath = join(directory, 'stopped')
  const stopping = new AbortController()
  const images = oneAtATime(
    createProcessProcessor({
      signal: stopping.signal,
      workerPath: script(`
        process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(pidPath)}, String(process.pid))
        setInterval(() => undefined, 1000)
      `),
    }),
  )
  const both = [images.convert(picture), images.convert(picture)]
  const pid = await pidIn(pidPath)
  expect(isRunning(pid)).toBe(true)
  rmSync(pidPath)
  stopping.abort()
  expect(await Promise.all(both)).toEqual(['busy', 'busy'])
  expect(isRunning(pid)).toBe(false)
  expect(existsSync(pidPath)).toBe(false)
  expect(logged).toEqual([])
})

it('tells the process nothing of the server, neither in its environment nor in its arguments', async () => {
  const saidPath = join(directory, 'said')
  for (const name of [
    'AUTH_SECRET',
    'DATABASE_PATH',
    'NODE_OPTIONS',
    'PHOTOS_R2_SECRET_ACCESS_KEY',
  ]) {
    vi.stubEnv(name, name === 'NODE_OPTIONS' ? '--no-warnings' : 'made-up')
  }
  const path = script(`
    const { argv, env, execArgv } = process
    process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(saidPath)}, JSON.stringify({ argv, env, execArgv }))
    process.exit(0)
  `)
  await createProcessProcessor({ workerPath: path }).convert(picture)
  const { argv, env, execArgv } = JSON.parse(readFileSync(saidPath, 'utf8')) as {
    argv: string[]
    env: Record<string, string>
    execArgv: string[]
  }
  // macOS gives this one to every process.
  delete env.__CF_USER_TEXT_ENCODING
  expect(env).toEqual({})
  expect(argv).toEqual([process.execPath, path])
  expect(execArgv).toEqual([])
})
