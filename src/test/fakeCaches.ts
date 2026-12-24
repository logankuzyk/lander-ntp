/** The browser's Cache Storage in memory, as far as own photos use it. A test stubs `caches` with it. */
export function fakeCaches() {
  const stored = new Map<string, Map<string, Blob>>()
  const open = async (name: string) => {
    const files = stored.get(name) ?? new Map<string, Blob>()
    stored.set(name, files)
    return {
      delete: async (request: Request | string) =>
        files.delete(typeof request === 'string' ? request : request.url),
      keys: async () => [...files.keys()].map((url) => ({ url })),
      match: async (url: string) => {
        const file = files.get(url)
        return file && { blob: async () => file }
      },
      put: async (url: string, response: Response) => {
        const file = await response.blob()
        files.set(url, file)
      },
    }
  }
  return {
    delete: async (name: string) => stored.delete(name),
    has: async (name: string) => stored.has(name),
    /** The ids of the photos with a file in this cache. */
    ids: (name: string) =>
      [...(stored.get(name)?.keys() ?? [])].map((url) => new URL(url).pathname.slice(1)),
    open,
  }
}
