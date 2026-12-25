import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import config from '../wxt.config'

const RELEASE_CHECK =
  process.env.GITHUB_BASE_REF === 'main' ||
  process.env.GITHUB_REF === 'refs/heads/main' ||
  process.env.LANDER_RELEASE_CHECK === '1'

const policy = readFileSync('PRIVACY.md', 'utf8')

describe('the privacy policy', () => {
  it.skipIf(!RELEASE_CHECK)('has every fact filled in (skipped outside release check)', () => {
    expect(policy).not.toMatch(/\[\[.*?\]\]/)
  })

  it('names the kinds of data that Firefox asks about', async () => {
    if (typeof config.manifest !== 'function') throw new Error('Manifest must be generated')
    const manifest = await config.manifest({
      browser: 'firefox',
      command: 'build',
      manifestVersion: 3,
      mode: 'production',
    })
    expect(
      manifest.browser_specific_settings?.gecko?.data_collection_permissions?.optional,
    ).toEqual(['locationInfo', 'personallyIdentifyingInfo', 'authenticationInfo'])
    expect(policy).toContain(
      'personally identifying information, authentication information and location',
    )
  })

  it('does not say that Lander has no accounts or collects nothing', () => {
    expect(policy).not.toMatch(/has no accounts|does not collect/)
  })
})
