import { builtinEnvironments } from 'vitest/runtime'

/**
 * What stays as Node has it. The server runs in the same process as the page, and does not work with
 * the requests of a browser, which the environment `happy-dom` puts in their place.
 */
const OF_NODE = [
  'AbortController',
  'AbortSignal',
  'Blob',
  'fetch',
  'File',
  'FormData',
  'Headers',
  'Request',
  'Response',
] as const

const own = OF_NODE.map((name) => [name, globalThis[name]] as const)
// For the rest of the file that imports this, which has a process of its own.
await builtinEnvironments['happy-dom'].setup(globalThis, {})
const OfPage = globalThis.FormData
Object.assign(globalThis, Object.fromEntries(own))

/** Node's, which can also be made of a form on the page. */
globalThis.FormData = class extends FormData {
  constructor(form?: HTMLFormElement) {
    super()
    if (form) new OfPage(form).forEach((value, name) => this.append(name, value as string))
  }
}
