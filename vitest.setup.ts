import { act, cleanup } from '@testing-library/preact'
import { afterEach } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

afterEach(() => {
  // Effects are cleaned up after the paint, so without `act` they would run in the next test.
  act(cleanup)
  fakeBrowser.reset()
})
