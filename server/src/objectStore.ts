import { AwsClient } from 'aws4fetch'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { StatusError } from './errors.js'

export type StoredObject = { key: string; lastModified?: Date }

export type ObjectStore = {
  delete: (key: string) => Promise<void>
  get: (key: string) => Promise<Uint8Array | undefined>
  list: (prefix?: string) => Promise<StoredObject[]>
  /** A directory keeps no content type. */
  put: (key: string, value: Uint8Array, signal?: AbortSignal, contentType?: string) => Promise<void>
}

function safePath(root: string, key: string): string {
  if (!key || key.includes('\\') || key.startsWith('/')) throw new Error('Invalid object key')
  const path = resolve(root, key)
  const rel = relative(root, path)
  if (rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('Invalid object key')
  return path
}

async function walk(root: string, directory = root): Promise<StoredObject[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const objects: StoredObject[] = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) objects.push(...(await walk(root, path)))
    else if (entry.isFile()) {
      const details = await stat(path)
      objects.push({
        key: relative(root, path).split(sep).join('/'),
        lastModified: details.mtime,
      })
    }
  }
  return objects
}

export function createDirectoryObjectStore(root: string): ObjectStore {
  const absoluteRoot = resolve(root)
  return {
    delete: async (key) => {
      await rm(safePath(absoluteRoot, key), { force: true })
    },
    get: async (key) => {
      try {
        return new Uint8Array(await readFile(safePath(absoluteRoot, key)))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      }
    },
    list: async (prefix = '') => {
      await mkdir(absoluteRoot, { recursive: true })
      return (await walk(absoluteRoot)).filter((object) => object.key.startsWith(prefix))
    },
    put: async (key, value, signal) => {
      const path = safePath(absoluteRoot, key)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, value, { signal })
    },
  }
}

export type R2Credentials = {
  accessKeyId: string
  accountId: string
  bucket: string
  secretAccessKey: string
}

function decodeXml(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

function refused({ status }: Response): StatusError {
  return new StatusError('ObjectStoreError', `R2 request failed with status ${status}`, status)
}

export function createR2ObjectStore(
  credentials: R2Credentials,
  requestTimeoutMs = 10_000,
): ObjectStore {
  const client = new AwsClient({
    accessKeyId: credentials.accessKeyId,
    region: 'auto',
    secretAccessKey: credentials.secretAccessKey,
    service: 's3',
  })
  const endpoint = `https://${credentials.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(
    credentials.bucket,
  )}`
  const objectUrl = (key: string) =>
    `${endpoint}/${key.split('/').map(encodeURIComponent).join('/')}`
  /** The time limit is for all of it, until `read` has what it wants of the answer. */
  const request = async <T>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Promise<T> => {
    const timeout = new AbortController()
    const timer = setTimeout(
      () => timeout.abort(new Error('Object store request timed out')),
      requestTimeoutMs,
    )
    const signal = init.signal ? AbortSignal.any([init.signal, timeout.signal]) : timeout.signal
    try {
      return await read(await client.fetch(url, { ...init, signal }))
    } finally {
      clearTimeout(timer)
    }
  }
  const refuseFailure = async (response: Response) => {
    if (!response.ok) throw refused(response)
  }

  return {
    delete: async (key) => {
      await request(objectUrl(key), { method: 'DELETE' }, refuseFailure)
    },
    get: (key) =>
      request(objectUrl(key), {}, async (response) => {
        if (response.status === 404) return undefined
        await refuseFailure(response)
        return new Uint8Array(await response.arrayBuffer())
      }),
    list: async (prefix = '') => {
      const objects: StoredObject[] = []
      let token: string | undefined
      do {
        const query = new URLSearchParams({ 'list-type': '2', prefix })
        if (token) query.set('continuation-token', token)
        const xml = await request(`${endpoint}?${query}`, {}, async (response) => {
          await refuseFailure(response)
          return response.text()
        })
        objects.push(
          ...[...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, contents]) => {
            const key = contents?.match(/<Key>([\s\S]*?)<\/Key>/)?.[1]
            const modified = contents?.match(/<LastModified>([\s\S]*?)<\/LastModified>/)?.[1]
            if (!key) throw new Error('R2 returned an object without a key')
            return {
              key: decodeXml(key),
              ...(modified ? { lastModified: new Date(modified) } : {}),
            }
          }),
        )
        const truncated = xml.match(/<IsTruncated>(true|false)<\/IsTruncated>/)?.[1] === 'true'
        const nextToken = xml.match(
          /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/,
        )?.[1]
        token = truncated && nextToken ? decodeXml(nextToken) : undefined
      } while (token)
      return objects
    },
    put: async (key, value, signal, contentType) => {
      await request(
        objectUrl(key),
        {
          // A copy: a small Buffer is a view of memory that Node shares with other data, and its own
          // `slice` copies nothing.
          body: new Uint8Array(value).buffer,
          ...(contentType ? { headers: { 'content-type': contentType } } : {}),
          method: 'PUT',
          signal,
        },
        refuseFailure,
      )
    },
  }
}
