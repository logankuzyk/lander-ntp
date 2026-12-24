import { describe, expect, it } from 'vitest'

import meta, { Laptop, Phone } from './SignInInvite.stories'

describe('the sign-in invite stories', () => {
  it('use the whole page at 1440 and 390', () => {
    expect(meta.title).toBe('Onboarding copy/Sign-in invite')
    expect(Laptop.globals).toEqual({ viewport: { value: 'laptop1440' } })
    expect(Phone.globals).toEqual({ viewport: { value: 'phone390' } })
  })
})
