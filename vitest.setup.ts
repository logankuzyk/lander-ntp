import { act, cleanup } from '@testing-library/preact'
import { afterEach } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

// No test reaches a real server, not even with what is still on its way as it ends: this is what a test
// that stubs `fetch` goes back to.
globalThis.fetch = () => Promise.reject(new TypeError('No network in tests'))

afterEach(() => {
  // Effects are cleaned up after the paint, so without `act` they would run in the next test.
  act(cleanup)
  fakeBrowser.reset()
})
