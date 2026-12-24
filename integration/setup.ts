import { fakeBrowser } from 'wxt/testing/fake-browser'

// The extension's modules look for a browser as they load. The devices in these tests do not use it:
// each has a storage of its own.
Object.assign(globalThis, { browser: fakeBrowser, chrome: fakeBrowser })
