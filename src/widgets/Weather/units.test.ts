import { afterEach, describe, expect, it, vi } from 'vitest'

import { effectiveUnit } from './units'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Weather unit for a place', () => {
  it('uses the selected place country even when the browser language differs', () => {
    vi.stubGlobal('navigator', { language: 'en-CA' })

    expect(effectiveUnit('automatic', { countryCode: 'US' })).toBe('fahrenheit')
    expect(effectiveUnit('automatic', { countryCode: 'CA' })).toBe('celsius')
  })

  it('uses the locale when the place has no country code', () => {
    vi.stubGlobal('navigator', { language: 'en-US' })

    expect(effectiveUnit('automatic', {})).toBe('fahrenheit')
  })

  it('keeps a manual choice even when it differs from the place convention', () => {
    vi.stubGlobal('navigator', { language: 'en-CA' })

    expect(effectiveUnit('celsius', { countryCode: 'US' })).toBe('celsius')
    expect(effectiveUnit('fahrenheit', { countryCode: 'CA' })).toBe('fahrenheit')
  })
})
