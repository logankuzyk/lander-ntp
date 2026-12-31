import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { COPY, placeholder } from './copy'

const RELEASE_CHECK =
  process.env.GITHUB_BASE_REF === 'main' ||
  process.env.GITHUB_REF === 'refs/heads/main' ||
  process.env.LANDER_RELEASE_CHECK === '1'

const KEYS = [
  'sign-in',
  'sign-in-invite.title',
  'welcome.body',
  'welcome.heading-prefix',
  'tour-done.body',
  'tour-done.title',
  'welcome.close',
  'welcome.sign-in',
  'welcome.tour',
  'tour-edit.title',
  'tour-edit.body',
  'tour-edit.chrome-bar',
  'tour-edit.read-only-body',
  'tour-add.title',
  'tour-add.body',
  'tour-add.setup',
  'tour-photos.title',
  'tour-photos.body',
  'news-accounts.title',
  'news-accounts.body',
  'news-layout.title',
  'news-layout.body',
  'news-photo-details.title',
  'news-photo-details.body',
  'news-widgets-add.title',
  'news-widgets-add.body',
  'news-photo-heart.title',
  'news-photo-heart.body',
  'news-background.title',
  'news-background.body',
  'callout.dismiss',
  'tour.next',
  'tour-leave.body',
  'tour-leave.leave',
  'tour-leave.stay',
  'tour.done',
  'news.show-me',
  'news.got-it',
].sort()

const UI_FILES = [
  '../account/SignInDialog.tsx',
  '../components/Welcome/Welcome.tsx',
  '../components/Callout/Callout.tsx',
  '../components/Callout/PageTour.tsx',
  '../components/Callout/PageNews.tsx',
  '../components/Callout/PageSignInInvite.tsx',
  '../components/SettingsPanel/SettingsPanel.tsx',
  './callouts.ts',
]

describe('onboarding copy', () => {
  it('uses the owners words for the sign-in offers', () => {
    expect(COPY['sign-in']).toBe('Sign in')
    expect(COPY['sign-in-invite.title']).toBe('Sync your layout')
    expect(COPY['welcome.sign-in']).toBe('Sign in/sign up')
  })
  it('has the words about accounts exactly as the owner wrote them', () => {
    expect(COPY['news-accounts.title']).toBe('New: accounts')
    expect(COPY['news-accounts.body']).toBe(
      "Sign in or create an account to sync your layout across browsers. It's optional, and Lander stores your email address, settings, and layout.",
    )
  })

  it('uses the owners words for the stop at Done', () => {
    expect(COPY['tour-done.title']).toBe('Widget added')
    expect(COPY['tour-done.body']).toBe(
      "Set it up now if you like. Press Done when you're finished.",
    )
  })

  it('contains exactly the listed strings', () => {
    expect(Object.keys(COPY).sort()).toEqual(KEYS)
  })

  it('marks unfinished copy with the complete placeholder brackets', () => {
    expect(placeholder('copy-test.key')).toBe('[[WRITE copy-test.key]]')
  })

  it('routes every listed string through the UI', () => {
    const ui = UI_FILES.map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join(
      '\n',
    )
    for (const key of KEYS) expect(ui, key).toContain(`COPY['${key}']`)
  })

  it.skipIf(!RELEASE_CHECK)(
    'has no placeholders in release builds (skipped outside release check)',
    () => {
      for (const [key, value] of Object.entries(COPY)) {
        expect(value, key).not.toMatch(/^\[\[WRITE .+\]\]$/)
      }
    },
  )
})
