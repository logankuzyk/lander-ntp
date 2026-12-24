import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createDirectoryObjectStore, createR2ObjectStore } from './objectStore.js'

const directories: string[] = []

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const directory of directories.splice(0)) rmSync(directory, { force: true, recursive: true })
})

describe('directory object store', () => {
  it('round-trips bytes, lists keys, and deletes an object', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lander-objects-'))
    directories.push(directory)
    const store = createDirectoryObjectStore(directory)

    await store.put('dumps/one.db.gz', new Uint8Array([1, 2, 3]))
    await store.put('deleted-ids.json', new TextEncoder().encode('[]'))
    await store.put('other/dumps/two.db.gz', new Uint8Array([4]))

    expect(await store.get('dumps/one.db.gz')).toEqual(new Uint8Array([1, 2, 3]))
    expect((await store.list('dumps/')).map((object) => object.key)).toEqual(['dumps/one.db.gz'])
    await store.delete('dumps/one.db.gz')
    expect(await store.get('dumps/one.db.gz')).toBeUndefined()
  })

  it('refuses object keys that escape the configured directory', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lander-objects-'))
    directories.push(directory)
    const store = createDirectoryObjectStore(join(directory, 'objects'))

    await expect(store.put('../outside', new Uint8Array([1]))).rejects.toThrow(/Invalid object key/)
    await expect(store.get('../outside')).rejects.toThrow(/Invalid object key/)
    await expect(store.delete('../outside')).rejects.toThrow(/Invalid object key/)
  })
})

describe('R2 object store', () => {
  it('aborts a stalled fetch after its request timeout', async () => {
    const requestSignal: { value: AbortSignal | null } = { value: null }
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      requestSignal.value = init?.signal ?? (_input instanceof Request ? _input.signal : null)
      return new Promise<Response>((_resolve, reject) => {
        if (requestSignal.value?.aborted) {
          reject(requestSignal.value.reason)
          return
        }
        requestSignal.value?.addEventListener('abort', () => reject(requestSignal.value?.reason), {
          once: true,
        })
      })
    })
    vi.stubGlobal('fetch', fetcher)
    const store = createR2ObjectStore(
      {
        accessKeyId: 'fake-access-key',
        accountId: 'fake-account',
        bucket: 'fake-bucket',
        secretAccessKey: 'fake-secret-key',
      },
      10,
    )
    const pending = store.put('deleted-ids.json', new TextEncoder().encode('[]'))
    const aborted = await Promise.race([
      pending.then(
        () => false,
        () => true,
      ),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
    ])

    expect(aborted).toBe(true)
    expect(requestSignal.value?.aborted).toBe(true)
  })

  it.each(['get', 'list'] as const)(
    'gives up on a body that stalls, at a %s',
    async (method) => {
      vi.stubGlobal('fetch', async ({ signal }: Request) => {
        // As fetch does. On a slow machine the time can be up before the request is signed.
        signal.throwIfAborted()
        // The answer is there, and its body ends with the signal.
        const body = new ReadableStream({
          start: (controller) => {
            controller.enqueue(new Uint8Array([1]))
            signal.addEventListener('abort', () => controller.error(signal.reason))
          },
        })
        return new Response(body)
      })
      const store = createR2ObjectStore(
        {
          accessKeyId: 'fake-access-key',
          accountId: 'fake-account',
          bucket: 'fake-bucket',
          secretAccessKey: 'fake-secret-key',
        },
        100,
      )
      await expect(store[method]('own-1.webp')).rejects.toThrow('timed out')
    },
    1000,
  )

  it('sends the content type of an object that has one', async () => {
    const sent: Request[] = []
    vi.stubGlobal('fetch', async (input: Request) => {
      sent.push(input)
      return new Response(null)
    })
    const store = createR2ObjectStore({
      accessKeyId: 'fake-access-key',
      accountId: 'fake-account',
      bucket: 'fake-bucket',
      secretAccessKey: 'fake-secret-key',
    })
    await store.put('own-1.webp', new Uint8Array([1]), undefined, 'image/webp')
    await store.put('deleted-ids.json', new Uint8Array([1]))
    expect(
      sent.map(({ headers, url }) => [new URL(url).pathname, headers.get('content-type')]),
    ).toEqual([
      ['/fake-bucket/own-1.webp', 'image/webp'],
      ['/fake-bucket/deleted-ids.json', null],
    ])
  })

  it('sends only its own part of a larger buffer', async () => {
    const sent: Uint8Array[] = []
    vi.stubGlobal('fetch', async (input: Request) => {
      sent.push(new Uint8Array(await input.arrayBuffer()))
      return new Response(null)
    })
    const store = createR2ObjectStore({
      accessKeyId: 'fake-access-key',
      accountId: 'fake-account',
      bucket: 'fake-bucket',
      secretAccessKey: 'fake-secret-key',
    })
    const both = Buffer.from([1, 2, 3, 4, 5])
    await store.put('one.webp', both.subarray(0, 2))
    await store.put('two.webp', both.subarray(2))
    expect(sent).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])])
  })
})
